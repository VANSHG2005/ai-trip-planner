import { check, planRequest, parseRequest, messageRequest, PlannerError } from './schema.js'
import { parsePreferences, TripPlannerAgent } from './agent.js'
export async function orchestrate(body, { account, store, model, api, progress, log }) {
  if (body?.action === 'parse') {
    check(parseRequest, body)
    return { spec: await parsePreferences(body.text, model) }
  }
  const create = body?.action === 'create'
  check(create ? planRequest : messageRequest, body)
  const saved = await store.read(body.id)
  const old = saved?.document
  const owner = old?.ownerUid ? old.ownerUid === account.uid : old?.userEmail === account.email
  if (create && old) {
    if (!owner) throw new PlannerError('Trip identifier unavailable.', 409)
    return { id: body.id }
  }
  if (!create && !old) throw new PlannerError('Trip not found.', 404)
  if (!create && !owner && !(await store.isEditor(body.id, account.email)))
    throw new PlannerError('You do not have access to this trip.', 403)
  const prior = old?.planner?.messages?.find(
    (m) => m.requestId === body.requestId && m.role === 'assistant',
  )
  if (!create && prior) return { id: body.id, reply: prior.content, trip: old }
  const selection = old?.userSelection
  const spec = create
    ? body.spec
    : old.planner?.spec || {
        destination: selection?.location?.properties?.formatted,
        days: Number(selection?.noOfDays),
        budget: selection?.budget,
        traveler: String(selection?.traveler),
      }
  if (body.day && !owner) throw new PlannerError('Only the trip owner can edit a day.', 403)
  if (body.day > spec.days) throw new PlannerError('That day is outside the trip.')
  const agent = new TripPlannerAgent(model, api, log)
  const planned = await agent.plan({
    spec,
    previous: old,
    text: body.text,
    lockedDay: body.day,
    readOnly: !create && !owner,
    progress,
  })
  if (!create && !owner) return { id: body.id, reply: planned.reply }
  const nextSpec = planned.spec || spec
  const location = planned.result?.destination
  const messages = create
    ? []
    : [
        ...(old.planner?.messages || []),
        { role: 'user', content: body.text },
        { role: 'assistant', content: planned.reply, requestId: body.requestId },
      ].slice(-16)
  const doc = {
    ...old,
    id: body.id,
    userEmail: account.email,
    ownerUid: account.uid,
    createdAt: old?.createdAt || new Date().toISOString(),
    userSelection: {
      ...selection,
      ...(location
        ? {
            location: {
              ...selection?.location,
              properties: { ...selection?.location?.properties, ...location },
            },
          }
        : {}),
      noOfDays: nextSpec.days,
      budget: nextSpec.budget,
      traveler: nextSpec.traveler,
    },
    tripData: planned.result ? { ...old?.tripData, tripData: planned.result } : old.tripData,
    planner: {
      schemaVersion: create || old?.planner?.schemaVersion === 2 ? 2 : 1,
      spec: nextSpec,
      messages,
      revision: (old?.planner?.revision || 0) + 1,
    },
  }
  progress?.('Saving your trip')
  await store.save(body.id, doc, saved?.version)
  return create ? { id: body.id } : { id: body.id, reply: planned.reply, trip: doc }
}
