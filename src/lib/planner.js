import { auth } from '@/service/firebaseConfig'
import { readPlannerResponse } from './plannerStream'
export async function plannerRequest(body, onProgress) {
  await auth.authStateReady()
  const user = auth.currentUser
  if (!user) throw new Error('Sign in to use the trip planner.')
  const response = await fetch('/api/planner', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
      Authorization: 'Bearer ' + (await user.getIdToken()),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000),
  })
  return readPlannerResponse(response, onProgress)
}
export async function lookup(kind, query, signal) {
  const res = await fetch('/api/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, query }),
    signal: signal || AbortSignal.timeout(12000),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Lookup failed.')
  return data.result
}
