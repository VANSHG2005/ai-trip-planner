import { randomUUID } from 'node:crypto'
import { providers } from './providers.js'
import { gemini } from './agent.js'
import { authenticate, tripStore } from './store.js'
import { orchestrate } from './orchestrator.js'
import { check, choice, object, PlannerError, string } from './schema.js'
const buckets = new Map()
function limit(key, max) {
  const now = Date.now()
  if (buckets.size > 10000) for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k)
  const b = buckets.get(key)
  if (!b || b.until <= now) {
    if (buckets.size > 20000) throw new PlannerError('Service busy.', 429)
    buckets.set(key, { n: 1, until: now + 60000 })
    return
  }
  if (++b.n > max) throw new PlannerError('Too many requests. Try again in a minute.', 429)
}
async function readBody(req) {
  if (!req.headers['content-type']?.startsWith('application/json'))
    throw new PlannerError('Send a JSON request.', 415)
  if (Number(req.headers['content-length']) > 16384) throw new PlannerError('Request too large.', 413)
  let raw = req.body
  if (raw === undefined) {
    const chunks = []
    let bytes = 0
    for await (const chunk of req) {
      bytes += chunk.length
      if (bytes > 16384) throw new PlannerError('Request too large.', 413)
      chunks.push(chunk)
    }
    raw = Buffer.concat(chunks).toString('utf8')
  }
  if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw)) > 16384)
    throw new PlannerError('Request too large.', 413)
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    throw new PlannerError('Invalid JSON request.', 400)
  }
}
const lookup = object({ kind: choice(['destination', 'photo']), query: string(300) })
export function handler(env, dependencies = {}) {
  const {
    verify = authenticate,
    repository = tripStore,
    makeModel = gemini,
    makeApi = providers,
    logger = (e) => console.info(JSON.stringify(e)),
  } = dependencies
  return async (req, res) => {
    const id = randomUUID(),
      controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(110000)])
    res.once('close', () => controller.abort())
    const log = (e) => logger({ requestId: id, ...e })
    const send = (status, value) => {
      if (res.destroyed) return
      if (!res.headersSent) {
        res.statusCode = status
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
      }
      res.end(JSON.stringify(value) + '\n')
    }
    res.setHeader('Cache-Control', 'no-store')
    try {
      const path = new URL(req.url, 'http://localhost').pathname
      if (req.method === 'GET' && path === '/api/planner') {
        send(200, { status: 'ok' })
        return
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        throw new PlannerError('Method not allowed.', 405)
      }
      const ip = env.VERCEL
        ? req.headers['x-vercel-forwarded-for'] || req.socket.remoteAddress
        : req.socket.remoteAddress
      limit('ip/' + ip, 180)
      const body = await readBody(req)
      const api = makeApi(env, signal)
      if (path === '/api/lookup') {
        check(lookup, body)
        limit('lookup/' + ip, 100)
        const result =
          body.kind === 'photo' ? await api.photos(body.query) : await api.destinations(body.query, true)
        send(200, { result })
        return
      }
      if (path !== '/api/planner') throw new PlannerError('Endpoint not found.', 404)
      const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
      const account = await verify(token, env, signal)
      limit('account/' + account.uid, 8)
      const store = repository(env, token, signal)
      const model = makeModel(env, signal)
      const progress = (stage) => {
        if (!req.headers.accept?.includes('application/x-ndjson') || res.destroyed) return
        if (!res.headersSent) res.setHeader('Content-Type', 'application/x-ndjson')
        res.write(JSON.stringify({ stage }) + '\n')
      }
      const result = await orchestrate(body, { account, model, store, api, progress, log })
      log({ action: 'planner', ok: true })
      send(200, { result })
    } catch (e) {
      const status = e instanceof PlannerError ? e.status : signal.aborted ? 504 : 503
      log({ action: 'request', ok: false, status })
      send(status, {
        error:
          e instanceof PlannerError
            ? e.message
            : 'The service could not complete this request. Please retry.',
        status,
      })
    }
  }
}
