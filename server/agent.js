import { GoogleGenAI } from '@google/genai'
import { check, intentSchema, outputSchema, partialSpec, PlannerError, specSchema } from './schema.js'
import { plannerInstructions, parseInstructions, intentInstructions } from './instructions.js'
import { createRegistry } from './tools.js'

export function gemini(env, signal) {
  if (!env.GEMINI_API_KEY) throw new PlannerError('The planning model is not configured.', 503)
  const client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY })
  return async (contents, config) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await client.models.generateContent({
          model: env.GEMINI_MODEL || 'gemini-2.5-flash',
          contents,
          config: {
            temperature: 0.2,
            abortSignal: signal,
            httpOptions: { timeout: 30000 },
            ...config,
          },
        })
        const message = result.candidates?.[0]?.content
        if (!message?.parts?.length)
          throw new PlannerError('The planner returned an empty response.', 502)
        return message
      } catch (e) {
        if (attempt === 0 && !signal.aborted && [429, 503].includes(e.status)) continue
        throw new PlannerError('The planning model is unavailable. Please try again.', 503)
      }
    }
  }
}
const user = (value) => ({ role: 'user', parts: [{ text: JSON.stringify(value) }] })
async function structuredInput(model, input, schema, instructions, label) {
  const response = await model([user(input)], {
    systemInstruction: instructions,
    responseMimeType: 'application/json',
    responseJsonSchema: schema,
  })
  let parsed
  try {
    parsed = JSON.parse(
      response.parts
        .filter((p) => !p.thought)
        .map((p) => p.text || '')
        .join(''),
    )
  } catch {
    throw new PlannerError('Could not extract ' + label + '. Please rephrase your request.')
  }
  return check(schema, parsed, label)
}
export function parsePreferences(text, model) {
  return structuredInput(
    model,
    { request: text, today: new Date().toISOString().slice(0, 10) },
    partialSpec,
    parseInstructions,
    'preferences',
  )
}
export class TripPlannerAgent {
  constructor(model, api, log = () => {}) {
    this.model = model
    this.api = api
    this.log = log
  }
  /** @param {{spec:Record<string,any>,previous?:any,text?:string,lockedDay?:number,readOnly?:boolean,progress?:(stage:string)=>void}} options */
  async plan({ spec, previous, text = '', lockedDay, readOnly = false, progress = () => {} }) {
    check(specSchema, spec, 'Trip preferences')
    progress('Researching the destination')
    const old = previous?.tripData?.tripData
    const matches = old?.destination ? [old.destination] : await this.api.destinations(spec.destination)
    const exact = matches.find(
      (p) => p.formatted.toLowerCase() === spec.destination.trim().toLowerCase(),
    )
    if (!exact && new Set(matches.map((p) => p.formatted)).size > 1)
      throw new PlannerError(
        'Several destinations match. Select a city and region from the destination search.',
      )
    const destination = exact || matches[0]
    if (!destination)
      throw new PlannerError('No matching destination found. Choose a more specific city.')
    const history =
      previous?.planner?.messages?.slice(-6).map(({ role, content }) => ({ role, content })) || []
    const scope =
      previous && !lockedDay && !readOnly
        ? await structuredInput(
            this.model,
            { request: text, numberOfDays: spec.days, history },
            intentSchema,
            intentInstructions,
            'follow-up intent',
          )
        : null
    const expectsEdit = Boolean(lockedDay || scope?.mode === 'change')
    const registry = createRegistry({
      spec,
      destination,
      previous,
      api: this.api,
      lockedDay,
      request: text,
      scope,
      readOnly: readOnly || scope?.mode === 'question',
      log: this.log,
    })
    if (!previous && spec.cap) {
      const estimate = await registry.run('calculateTripBudget', {})
      if (estimate.total > spec.cap)
        throw new PlannerError(
          'The estimated ' +
            estimate.currency +
            ' ' +
            estimate.total +
            ' exceeds your limit of ' +
            spec.cap +
            '. Adjust the tier, duration, group size or limit.',
        )
    }
    /** @type {import("@google/genai").Content[]} */
    const contents = [
      user({
        task: previous ? 'follow-up' : 'create',
        spec,
        destination,
        request: text,
        onlyChangeDay: lockedDay,
        scope,
        history,
        savedDays: old?.itinerary?.map((d) => d.day),
        savedHotels: old?.hotels?.map((h) => h.hotelName),
        savedBudget: old?.budgetEstimate,
        readOnly,
      }),
    ]
    if (!previous) {
      progress('Finding attractions, restaurants and hotels')
      const categories = ['searchAttractions', 'searchRestaurants', 'searchHotels']
      const results = await Promise.all(
        categories.map(async (name) => {
          try {
            return [name, await registry.run(name, {})]
          } catch (e) {
            if (name === 'searchAttractions') throw e
            return [name, { unavailable: true }]
          }
        }),
      )
      contents.push(user({ research: Object.fromEntries(results) }))
    }
    progress(previous ? 'Reviewing your request' : 'Creating the day-by-day itinerary')
    let revisions = 0,
      lastIssue = ''
    for (let round = 0; round < 8; round++) {
      const reply = await this.model(contents, {
        systemInstruction: plannerInstructions,
        tools: [{ functionDeclarations: registry.declarations }],
      })
      contents.push(reply)
      const calls = reply.parts.filter((p) => p.functionCall).map((p) => p.functionCall)
      if (!calls.length) {
        const answer = reply.parts
          .filter((p) => !p.thought)
          .map((p) => p.text || '')
          .join('')
          .trim()
          .slice(0, 2400)
        if (previous && !expectsEdit && !revisions && answer) return { reply: answer }
        if (++revisions > 2) break
        contents.push(
          user({ validation: lastIssue || 'Submit the requested itinerary using proposeChanges.' }),
        )
        continue
      }
      const parts = []
      for (const call of calls) {
        let response
        try {
          if (call.name === 'proposeChanges') progress('Checking routes, schedule and budget')
          const value = await registry.run(call.name, call.args || {})
          if (call.name === 'proposeChanges') {
            // Old records can contain untyped, unchanged recommendations. New days are always checked inside the tool.
            if (!previous || previous.planner?.schemaVersion === 2)
              check(outputSchema, value.result, 'Itinerary')
            return {
              ...value,
              reply: previous ? 'Saved the requested trip changes.' : 'Your trip is ready.',
            }
          }
          response = { value }
        } catch (e) {
          if (!(e instanceof PlannerError) || e.status === 403) throw e
          lastIssue = e.message
          if (call.name === 'proposeChanges' && ++revisions > 2) throw e
          response = { error: lastIssue }
        }
        parts.push({
          functionResponse: { name: call.name, ...(call.id ? { id: call.id } : {}), response },
        })
      }
      contents.push({ role: 'user', parts })
    }
    throw new PlannerError(
      lastIssue || 'The planner could not produce a validated itinerary. Try a narrower request.',
    )
  }
}
