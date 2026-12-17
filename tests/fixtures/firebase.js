// Used only by the browser test build through an explicit Vite alias.
const user = {
  uid: 'demo',
  email: 'demo@example.test',
  displayName: 'Demo',
  getIdToken: async () => 'fixture',
}
export const auth = {
  currentUser: user,
  authStateReady: async () => {},
  onAuthStateChanged(cb) {
    cb(user)
    return () => {}
  },
}
export const db = {}
export const doc = (_, collection, id) => ({ collection, id })
export async function getDoc(ref) {
  const r = ref.collection === 'AITrips' ? await fetch('/test-record/' + ref.id) : null
  const value = r?.ok ? await r.json() : null
  return { exists: () => !!value, data: () => value }
}
export const collection = (_, name) => name
export const where = (...values) => values
export const query = (...values) => values
export const getDocs = async () => ({ docs: [] })
export const serverTimestamp = () => 0
export const setDoc = async () => {}
export const deleteDoc = async () => {}
