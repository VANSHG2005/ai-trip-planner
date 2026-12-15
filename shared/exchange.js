export const USD_RATES_URL = 'https://open.er-api.com/v6/latest/USD'

let cached, pending
export async function displayRates(force = false) {
  if (!force && cached && Date.now() - cached.time < 3600000) return cached
  if (!pending)
    pending = (async () => {
      const response = await fetch(USD_RATES_URL, { signal: AbortSignal.timeout(7000) })
      if (!response.ok) throw new Error('Rates unavailable')
      const data = await response.json()
      if (data.result !== 'success' || data.rates?.USD !== 1) throw new Error('Invalid rate data')
      cached = { rates: data.rates, time: Date.now() }
      return cached
    })().finally(() => {
      pending = null
    })
  return pending
}
