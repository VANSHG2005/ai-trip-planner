import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable, Writable } from 'node:stream'
import { createRegistry } from '../server/tools.js'
import { gemini, TripPlannerAgent, parsePreferences } from '../server/agent.js'
import { orchestrate } from '../server/orchestrator.js'
import { check, outputSchema, specSchema, PlannerError } from '../server/schema.js'
import { authenticate, tripStore, encode, decode } from '../server/store.js'
import { providers } from '../server/providers.js'
import { optimizeDailyRoute, distanceKm, detectScheduleConflicts } from '../server/schedule.js'
import { handler } from '../server/http.js'
import { readPlannerResponse } from '../src/lib/plannerStream.js'

const destination = { formatted: 'Jaipur, India', lat: 26.92, lon: 75.8, country: 'India' }
const spec = {
  destination: destination.formatted,
  days: 3,
  traveler: '2 People',
  budget: 'Cheap',
  cap: 350,
}
const account = { uid: 'owner', email: 'owner@example.test' }
const makePlace = (name, index, kind) => ({
  id: kind + index,
  name,
  kind,
  address: name + ', Jaipur',
  category: kind,
  source: 'Fixture',
  openingHours: '09:00-18:00',
  geoCoordinates: { latitude: 26.92, longitude: 75.8 + index * 0.002 },
})
const catalog = {
  attraction: ['City Palace', 'Jantar Mantar', 'Albert Hall Museum', 'Hawa Mahal'].map((n, i) =>
    makePlace(n, i, 'attraction'),
  ),
  restaurant: [makePlace('Dining room', 4, 'restaurant')],
  hotel: [makePlace('Guest house', 0, 'hotel')],
}
const api = {
  destinations: async () => [destination],
  places: async (d, k) => catalog[k],
  weather: async () => null,
  rate: async () => 1,
  route: async (places) => ({
    minutes: places.slice(1).map(() => 8),
    distanceKm: 1.2,
    source: 'Geoapify routing',
  }),
}
const stop = (id, minutes = 60) => ({ id, minutes })
const draft = {
  days: [
    { day: 1, stops: [stop('p1'), stop('p5')] },
    { day: 2, stops: [stop('p2')] },
    { day: 3, stops: [stop('p3')] },
  ],
  hotels: ['p6'],
}
const call = (name, args) => ({ role: 'model', parts: [{ functionCall: { name, args } }] })
const sequence =
  (...responses) =>
  async () => {
    assert.ok(responses.length, 'Unexpected model call')
    return responses.shift()
  }
const proposed = () => call('proposeChanges', structuredClone(draft))
function memory() {
  const docs = new Map()
  return {
    isEditor: async (id, email) => email === 'shared@example.test',
    read: async (id) => structuredClone(docs.get(id) || null),
    save: async (id, document, version) => {
      assert.equal(docs.get(id)?.version, version)
      docs.set(id, { version: String(Number(version || 0) + 1), document: structuredClone(document) })
    },
  }
}
async function create(store = memory(), options = {}) {
  const deps = { store, api, account, model: sequence(proposed()), ...options }
  await orchestrate({ action: 'create', id: 'trip', spec }, deps)
  return (await store.read('trip')).document
}
test('three days with a cap use verified places, route times and deterministic group costs', async () => {
  const doc = await create(),
    data = doc.tripData.tripData
  check(outputSchema, data)
  assert.equal(data.itinerary.length, 3)
  assert.equal(data.hotels[0].hotelName, 'Guest house')
  assert.equal(data.itinerary[0].activities[1].startMinute, 608)
  assert.equal(data.budgetEstimate.total, 330)
  assert.deepEqual(data.budgetEstimate.breakdown, {
    hotel: 150,
    food: 90,
    activities: 60,
    transport: 30,
  })
  assert.ok(data.warnings.includes('Trip-date weather unavailable.'))
})
test('missing destination, missing essentials and invalid dates fail validation', () => {
  for (const invalid of [
    { ...spec, destination: '' },
    { budget: 'Cheap' },
    { ...spec, days: 1.5 },
    { ...spec, startDate: '2026-15-01' },
  ])
    assert.throws(() => check(specSchema, invalid), PlannerError)
})
test('natural-language extraction returns partial preferences without inventing defaults', async () => {
  assert.deepEqual(await parsePreferences('Three days', sequence({ parts: [{ text: '{"days":3}' }] })), {
    days: 3,
  })
  await assert.rejects(
    parsePreferences('Trip', sequence({ parts: [{ text: 'arbitrary' }] })),
    /Could not extract/,
  )
})
test('budget cap and unavailable exchange rates block saving', async () => {
  const store = memory()
  for (const [prefs, service, reason] of [
    [{ ...spec, cap: 100 }, api, /exceeds/],
    [
      { ...spec, currency: 'INR' },
      {
        ...api,
        rate: async () => {
          throw new PlannerError('Exchange rate unavailable')
        },
      },
      /Exchange rate/,
    ],
  ]) {
    await assert.rejects(
      orchestrate(
        { action: 'create', id: 'no', spec: prefs },
        { account, store, model: sequence(), api: service },
      ),
      reason,
    )
    assert.equal(await store.read('no'), null)
  }
})
test('the model can inspect a saved day and revise only that day', async () => {
  const store = memory(),
    old = await create(store)
  const model = sequence(
    call('getDay', { day: 2 }),
    call('searchAttractions', {}),
    call('proposeChanges', { days: [{ day: 2, stops: [stop('p4', 45)] }] }),
  )
  const request = { action: 'message', id: 'trip', requestId: 'edit1', text: 'Replace day two', day: 2 }
  const result = await orchestrate(request, { store, account, model, api })
  const before = old.tripData.tripData,
    after = result.trip.tripData.tripData
  assert.deepEqual(before.itinerary[0], after.itinerary[0])
  assert.deepEqual(before.itinerary[2], after.itinerary[2])
  assert.equal(after.itinerary[1].activities[0].placeName, 'Hawa Mahal')
  assert.deepEqual(before.hotels, after.hotels)
  assert.equal(result.trip.planner.revision, 2)
  assert.equal(result.trip.planner.messages.length, 2)
  const repeat = await orchestrate(request, { store, account, model: sequence(), api })
  assert.deepEqual(repeat.trip, result.trip)
})
test('duplicate, out-of-scope and distant stops are rejected and bounded retries can repair drafts', async () => {
  const builder = new TripPlannerAgent(
    sequence(call('proposeChanges', { days: [{ day: 1, stops: [stop('unknown')] }] }), proposed()),
    api,
  )
  assert.equal((await builder.plan({ spec })).result.itinerary.length, 3)
  const longRoute = {
    ...api,
    route: async () => ({ minutes: [130], distanceKm: 13, source: 'Geoapify routing' }),
  }
  await assert.rejects(
    new TripPlannerAgent(sequence(proposed(), proposed(), proposed()), longRoute).plan({ spec }),
    /closer or fewer/,
  )
  const store = memory(),
    old = await create(store)
  const registry = createRegistry({ spec, destination, api, previous: old, lockedDay: 2 })
  await registry.run('searchAttractions', {})
  await assert.rejects(
    registry.run('proposeChanges', { days: [{ day: 1, stops: [stop('p1')] }] }),
    /Only change Day/,
  )
  await assert.rejects(
    registry.run('proposeChanges', { days: [{ day: 2, stops: [stop('p1')] }] }),
    /Repeated stop/,
  )
})
test('invalid model output, unknown tools, malformed schedules and repeated tool calls fail closed', async () => {
  const registry = createRegistry({ spec, destination, api })
  await assert.rejects(registry.run('fetch', { url: 'https://example.com' }), /Unknown planner tool/)
  await assert.rejects(registry.run('getRoute', { keys: [] }), PlannerError)
  await assert.rejects(
    new TripPlannerAgent(async () => ({ parts: [{ text: 'here is an itinerary' }] }), api).plan({
      spec,
    }),
    /validated itinerary/,
  )
  await assert.rejects(
    new TripPlannerAgent(async () => call('searchAttractions', {}), api).plan({ spec }),
    /validated itinerary/,
  )
  assert.throws(() => check(outputSchema, { itinerary: [] }), PlannerError)
  assert.throws(
    () =>
      detectScheduleConflicts([
        {
          activities: [
            { placeName: 'A', startMinute: 600, durationMinutes: 60 },
            { placeName: 'B', startMinute: 625, durationMinutes: 20 },
          ],
        },
      ]),
    /Overlapping/,
  )
})
test('geographic ordering and weekday opening hours constrain proposed schedules', async () => {
  const a = catalog.attraction
  assert.deepEqual(
    optimizeDailyRoute([a[0], a[3], a[1]].map((place) => ({ place }))).map((x) => x.place.id),
    [a[0].id, a[1].id, a[3].id],
  )
  assert.equal(distanceKm(a[0].geoCoordinates, a[0].geoCoordinates), 0)
  const closed = {
    ...api,
    places: async (d, k) => catalog[k].map((p) => ({ ...p, openingHours: 'Mo 09:00-18:00' })),
  }
  await assert.rejects(
    new TripPlannerAgent(sequence(proposed(), proposed(), proposed()), closed).plan({
      spec: { ...spec, startDate: '2026-12-01' },
    }),
    /Outside opening hours/,
  )
})
test('failed research cannot invent attractions and unavailable weather is nonfatal', async () => {
  await assert.rejects(
    create(memory(), {
      api: {
        ...api,
        places: async () => {
          throw new PlannerError('Research unavailable', 503)
        },
      },
    }),
    /Research unavailable/,
  )
  const doc = await create(memory(), {
    api: {
      ...api,
      weather: async () => {
        throw new Error('Timeout')
      },
    },
  })
  assert.equal(doc.tripData.tripData.weather, null)
})
test('a shared reader may ask questions but cannot write a trip', async () => {
  const store = memory()
  await create(store)
  const req = { action: 'message', id: 'trip', text: 'Budget?', requestId: 'reader1' }
  const reader = { uid: 'shared', email: 'shared@example.test' }
  await assert.rejects(
    orchestrate(req, {
      account: { uid: 'other', email: 'other@example.test' },
      store,
      api,
      model: sequence(),
    }),
    (e) => e.status === 403,
  )
  const result = await orchestrate(req, {
    account: reader,
    store,
    api,
    model: sequence({ parts: [{ text: 'USD 330 for two.' }] }),
  })
  assert.equal(result.reply, 'USD 330 for two.')
  assert.equal((await store.read('trip')).document.planner.revision, 1)
  await assert.rejects(
    orchestrate(req, { account: reader, store, api, model: sequence(proposed()) }),
    /owner/,
  )
})
test('legacy documents can answer a follow-up without rewriting their itinerary', async () => {
  const store = memory(),
    old = await create(store)
  delete old.ownerUid
  delete old.planner
  await store.save('legacy', { ...old, id: 'legacy' }, undefined)
  const response = await orchestrate(
    { action: 'message', id: 'legacy', text: 'What did I plan?', requestId: '1' },
    {
      store,
      account,
      api,
      model: sequence(
        { parts: [{ text: JSON.stringify({ mode: 'question', sections: [], days: [] }) }] },
        { parts: [{ text: 'Three days in Jaipur.' }] },
      ),
    },
  )
  assert.deepEqual(response.trip.tripData, old.tripData)
  assert.equal(response.trip.planner.schemaVersion, 1)
})
test('Firestore request round-trip uses a Firebase token and conditional create/update', async () => {
  let fields,
    version = 0
  const fake = async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer token')
    if (opts.method === 'PATCH') {
      const q = new URL(url).searchParams
      if (
        (version && q.has('currentDocument.exists')) ||
        (q.has('currentDocument.updateTime') && q.get('currentDocument.updateTime') !== String(version))
      )
        return Response.json({ error: { status: 'FAILED_PRECONDITION' } }, { status: 400 })
      fields = JSON.parse(opts.body).fields
      version++
    }
    return fields
      ? Response.json({ fields, updateTime: String(version) })
      : Response.json({}, { status: 404 })
  }
  const store = tripStore(
    { VITE_FIREBASE_PROJECT_ID: 'test' },
    'token',
    new AbortController().signal,
    fake,
  )
  const doc = await create(store)
  assert.deepEqual(decode(encode(doc)), doc)
  await store.save('trip', doc, '1')
  await assert.rejects(store.save('trip', doc, '1'), (e) => e.status === 409)
  await assert.rejects(store.save('trip', doc), (e) => e.status === 409)
  await assert.rejects(store.read('../unsafe'), PlannerError)
})
test('provider adapters use bounded fixed endpoints and reject malformed route data', async () => {
  let count = 0
  const fake = async (url) => {
    const u = new URL(url)
    assert.equal(u.hostname, 'api.geoapify.com')
    if (u.pathname.endsWith('routing')) return Response.json({ features: [] })
    if (++count === 1) return Response.json({}, { status: 503 })
    return Response.json({ results: [destination, { formatted: 'broken' }] })
  }
  const service = providers({ GEOAPIFY_API_KEY: 'fixture' }, new AbortController().signal, fake)
  assert.deepEqual(await service.destinations('Jaipur'), [destination])
  assert.equal(count, 2)
  await assert.rejects(service.route(catalog.attraction.slice(0, 2), 'walk'), /No confirmed route/)
})
test('authentication refuses absent, expired and unverified identities', async () => {
  const env = { VITE_FIREBASE_API_KEY: 'test', VITE_FIREBASE_PROJECT_ID: 'test' },
    signal = new AbortController().signal
  await assert.rejects(authenticate('', env, signal), (e) => e.status === 401)
  await assert.rejects(
    authenticate('bad', env, signal, async () => Response.json({}, { status: 400 })),
    (e) => e.status === 401,
  )
  await assert.rejects(
    authenticate('token', env, signal, async () => Response.json({ users: [{ localId: 'u' }] })),
    (e) => e.status === 403,
  )
})
test('browser client consumes HTTP handler progress, saved edits, validation and error responses', async () => {
  const store = memory(),
    models = [
      sequence(proposed()),
      sequence(
        call('getDay', { day: 2 }),
        call('proposeChanges', { days: [{ day: 2, stops: [stop('p1', 30)] }] }),
      ),
    ]
  const handle = handler(
    {},
    {
      logger: () => {},
      verify: async (token) => {
        if (token !== 'fixture') throw new PlannerError('Sign in.', 401)
        return account
      },
      repository: () => store,
      makeModel: () => models.shift(),
      makeApi: () => api,
    },
  )
  async function post(body, token = 'fixture', method = 'POST') {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method,
      url: '/api/planner',
      socket: { remoteAddress: 'fixture' },
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/x-ndjson',
        'content-type': 'application/json',
      },
    })
    const chunks = [],
      headers = new Headers()
    const res = Object.assign(
      new Writable({
        write(chunk, enc, next) {
          chunks.push(chunk)
          res.headersSent = true
          next()
        },
      }),
      {
        headersSent: false,
        statusCode: 200,
        setHeader: (name, value) => headers.set(name, value),
      },
    )
    await handle(req, res)
    return new Response(Buffer.concat(chunks), { status: res.statusCode, headers })
  }
  const stages = []
  const result = await readPlannerResponse(await post({ action: 'create', id: 'web', spec }), (s) =>
    stages.push(s),
  )
  assert.equal(result.id, 'web')
  assert.ok(stages.includes('Checking routes, schedule and budget'))
  const changed = await readPlannerResponse(
    await post({ action: 'message', id: 'web', day: 2, requestId: 'one', text: 'Shorten this visit' }),
  )
  assert.equal(changed.trip.tripData.tripData.itinerary[1].activities[0].durationMinutes, 30)
  assert.equal((await post({ action: 'create' }, 'bad')).status, 401)
  await assert.rejects(
    readPlannerResponse(await post({ action: 'create', id: 'x', spec: {} })),
    /required property/,
  )
  assert.deepEqual(await (await post({}, 'fixture', 'GET')).json(), { status: 'ok' })
})

test('Gemini SDK emits native function declarations and consumes a function call', async (t) => {
  const signal = new AbortController().signal
  const registry = createRegistry({ spec, destination, api })
  let sent
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = JSON.parse(init.body)
    return Response.json({
      candidates: [{ content: call('searchAttractions', {}), finishReason: 'STOP' }],
    })
  })
  const model = gemini({ GEMINI_API_KEY: 'test-key' }, signal)
  const reply = await model([{ role: 'user', parts: [{ text: 'Research attractions' }] }], {
    systemInstruction: 'Research local facts',
    tools: [{ functionDeclarations: registry.declarations }],
  })
  assert.equal(reply.parts[0].functionCall.name, 'searchAttractions')
  assert.ok(
    sent.tools[0].functionDeclarations.some((t) => t.name === 'getRoute' && t.parametersJsonSchema),
  )
})
test('ambiguous destinations request clarification before researching places', async () => {
  await assert.rejects(
    new TripPlannerAgent(sequence(), {
      ...api,
      destinations: async () => [
        { ...destination, formatted: 'Springfield, Illinois' },
        { ...destination, formatted: 'Springfield, Missouri' },
      ],
    }).plan({ spec: { ...spec, destination: 'Springfield' } }),
    /Several destinations/,
  )
})
test('advisory tools return verified coordinates, actual route duration, allowances and limit checks', async () => {
  const registry = createRegistry({ spec, destination, api })
  const found = await registry.run('searchAttractions', {})
  const keys = found.slice(0, 2).map((p) => p.key)
  const coord = await registry.run('getPlaceCoordinates', { key: keys[0] })
  assert.deepEqual(coord, catalog.attraction[0].geoCoordinates)
  assert.deepEqual(await registry.run('calculateTravelTime', { keys }), { legs: [8], totalMinutes: 8 })
  assert.equal((await registry.run('estimateAccommodationCost', {})).amount, 150)
  assert.equal((await registry.run('estimateFoodCost', {})).amount, 90)
  assert.equal((await registry.run('estimateTransportationCost', {})).amount, 30)
  assert.equal((await registry.run('checkBudgetConstraints', { tier: 'Luxury' })).withinLimit, false)
})
test('a denied Firestore read fails before any planning call', async () => {
  const forbidden = tripStore(
    { VITE_FIREBASE_PROJECT_ID: 'test' },
    'token',
    new AbortController().signal,
    async () => Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 }),
  )
  await assert.rejects(
    orchestrate(
      { action: 'message', id: 'private', text: 'Read this', requestId: 'x' },
      { account, store: forbidden, api, model: sequence() },
    ),
    (e) => e.status === 403,
  )
})

test('free-form chat edits honor classified scope and require a saved change', async () => {
  const store = memory(),
    original = await create(store)
  const intent = { parts: [{ text: JSON.stringify({ mode: 'change', sections: ['days'], days: [2] }) }] }
  const model = sequence(
    intent,
    call('getDay', { day: 2 }),
    { parts: [{ text: 'Done.' }] },
    call('proposeChanges', { days: [{ day: 1, stops: [{ id: 'p1', minutes: 30 }] }] }),
    call('proposeChanges', { days: [{ day: 2, stops: [{ id: 'p1', minutes: 30 }] }] }),
  )
  const result = await orchestrate(
    { action: 'message', id: 'trip', text: 'Make Day 2 more relaxed.', requestId: 'chat-edit' },
    { account, store, api, model },
  )
  assert.equal(result.trip.tripData.tripData.itinerary[1].activities[0].durationMinutes, 30)
  assert.deepEqual(result.trip.tripData.tripData.itinerary[0], original.tripData.tripData.itinerary[0])
})
