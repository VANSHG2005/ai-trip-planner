import { check, PlannerError, uid } from './schema.js'
export async function authenticate(token, env, signal, fetcher = fetch) {
  if (!token || token.length > 8192) throw new PlannerError('Sign in to continue.', 401)
  const key = env.VITE_FIREBASE_API_KEY
  if (!key || !env.VITE_FIREBASE_PROJECT_ID) throw new PlannerError('Firebase is not configured.', 503)
  const r = await fetcher(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(key),
    {
      method: 'POST',
      body: JSON.stringify({ idToken: token }),
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
    },
  )
  if (!r.ok)
    throw new PlannerError(
      r.status >= 500 ? 'Sign-in verification unavailable.' : 'Sign in again to continue.',
      r.status >= 500 ? 503 : 401,
    )
  const account = (await r.json()).users?.[0]
  if (!account?.localId || !account.emailVerified || !account.email || account.disabled)
    throw new PlannerError('A verified account is required.', 403)
  return { uid: account.localId, email: account.email }
}
export function encode(value) {
  if (value === null) return { nullValue: null }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } }
  if (typeof value === 'object')
    return {
      mapValue: { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)])) },
    }
  if (typeof value === 'number')
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value }
  if (typeof value === 'boolean') return { booleanValue: value }
  return { stringValue: value }
}
export function decode(wire) {
  if ('mapValue' in wire)
    return Object.fromEntries(Object.entries(wire.mapValue.fields || {}).map(([k, v]) => [k, decode(v)]))
  if ('arrayValue' in wire) return (wire.arrayValue.values || []).map(decode)
  if ('integerValue' in wire) return Number(wire.integerValue)
  return Object.values(wire)[0]
}
export function tripStore(env, token, signal, fetcher = fetch) {
  const base =
    'https://firestore.googleapis.com/v1/projects/' +
    encodeURIComponent(env.VITE_FIREBASE_PROJECT_ID) +
    '/databases/(default)/documents/'
  async function request(id, suffix = '', options = {}, collection = 'AITrips') {
    check(uid, id)
    const r = await fetcher(base + collection + '/' + id + suffix, {
      ...options,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    if (r.status === 404 && !options.method) return null
    if (!r.ok) {
      const code = (await r.json().catch(() => ({}))).error?.status
      if (['ABORTED', 'ALREADY_EXISTS', 'FAILED_PRECONDITION'].includes(code))
        throw new PlannerError('Trip changed in another session. Reload and retry.', 409)
      if (r.status === 403) throw new PlannerError('You do not have access to this trip.', 403)
      throw new PlannerError('Trip storage unavailable. Try again.', 503)
    }
    return r.json()
  }
  return {
    async read(id) {
      const r = await request(id)
      return r ? { document: decode({ mapValue: { fields: r.fields } }), version: r.updateTime } : null
    },
    async isEditor(id, email) {
      const r = await request(id, '', {}, 'TripExpenses')
      if (!r) return false
      const editors = decode({ mapValue: { fields: r.fields } }).editors
      return Array.isArray(editors) && editors.includes(email)
    },
    async save(id, doc, version) {
      const condition = version
        ? 'currentDocument.updateTime=' + encodeURIComponent(version)
        : 'currentDocument.exists=false'
      await request(id, '?' + condition, { method: 'PATCH', body: JSON.stringify(encode(doc).mapValue) })
    },
  }
}
