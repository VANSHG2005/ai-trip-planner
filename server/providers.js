import { USD_RATES_URL } from '../shared/exchange.js'
import { PlannerError } from './schema.js'

/** @param {string} url @param {RequestInit} options @param {typeof fetch} fetcher */
export async function jsonFetch(url, options = {}, fetcher = fetch) {
  const { signal, ...rest } = options
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeout = AbortSignal.timeout(7000)
    let response
    try {
      response = await fetcher(url, {
        ...rest,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
    } catch {
      if (attempt === 0 && !rest.method && !signal?.aborted) continue
      throw new PlannerError('A data provider did not respond. Try again shortly.', 503)
    }
    if (response.ok) return response.json()
    if (attempt === 0 && !rest.method && [429, 502, 503, 504].includes(response.status)) continue
    throw new PlannerError('A data provider is unavailable. Try again shortly.', 503)
  }
}
const clean = (value, max = 300) =>
  typeof value === 'string'
    ? value
        .replace(/[\p{Cc}<>]/gu, ' ')
        .trim()
        .slice(0, max)
    : ''
export function providers(env, signal, fetcher = fetch) {
  const get = (url, params) => jsonFetch(url + '?' + new URLSearchParams(params), { signal }, fetcher)
  const geo = (path, params) => {
    if (!env.GEOAPIFY_API_KEY) throw new PlannerError('Destination research is not configured.', 503)
    return get('https://api.geoapify.com/' + path, { ...params, apiKey: env.GEOAPIFY_API_KEY })
  }
  const location = (p) => ({
    formatted: clean(p.formatted),
    lat: p.lat,
    lon: p.lon,
    country: clean(p.country),
  })
  return {
    async destinations(query, autocomplete = false) {
      const data = await geo('v1/geocode/' + (autocomplete ? 'autocomplete' : 'search'), {
        text: query,
        limit: 5,
        format: 'json',
      })
      return (data.results || [])
        .map(location)
        .filter((p) => p.formatted && Number.isFinite(p.lat) && Number.isFinite(p.lon))
    },
    async places(dest, kind) {
      const categories = {
        attraction: 'tourism.sights,entertainment.museum,leisure.park',
        restaurant: 'catering.restaurant',
        hotel: 'accommodation.hotel',
      }
      const data = await geo('v2/places', {
        categories: categories[kind],
        filter: `circle:${dest.lon},${dest.lat},20000`,
        bias: `proximity:${dest.lon},${dest.lat}`,
        limit: 100,
      })
      return (data.features || [])
        .map((f) => f.properties || {})
        .filter(
          (p) =>
            clean(p.name) && clean(p.place_id, 600) && Number.isFinite(p.lat) && Number.isFinite(p.lon),
        )
        .map((p) => ({
          id: clean(p.place_id, 600),
          name: clean(p.name),
          address: clean(p.formatted),
          kind,
          geoCoordinates: { latitude: p.lat, longitude: p.lon },
          openingHours: clean(p.datasource?.raw?.opening_hours),
          category: clean((p.categories || []).at(-1)),
          source: 'Geoapify / OpenStreetMap',
        }))
    },
    async route(places, mode) {
      const waypoints = places
        .map((p) => p.geoCoordinates.latitude + ',' + p.geoCoordinates.longitude)
        .join('|')
      const data = await geo('v1/routing', { waypoints, mode, units: 'metric' })
      const props = data.features?.[0]?.properties
      if (
        !Number.isFinite(props?.distance) ||
        props.distance < 0 ||
        props.legs?.length !== places.length - 1 ||
        !props.legs.every((l) => Number.isFinite(l.time) && l.time >= 0)
      )
        throw new PlannerError('No confirmed route for these stops.')
      const geometry = data.features[0].geometry
      const line =
        geometry?.type === 'MultiLineString'
          ? geometry.coordinates.flat()
          : geometry?.type === 'LineString'
            ? geometry.coordinates
            : []
      const stride = Math.max(1, Math.ceil(line.length / 100))
      const path = line
        .filter(
          (p, i) => Array.isArray(p) && p.length >= 2 && (i % stride === 0 || i === line.length - 1),
        )
        .map(([longitude, latitude]) => ({ latitude, longitude }))
        .filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
      return {
        ...(path.length > 1 ? { path } : {}),
        minutes: props.legs.map((l) => Math.ceil(l.time / 60)),
        distanceKm: Math.round(props.distance / 10) / 100,
        source: 'Geoapify routing',
      }
    },
    async weather(dest, spec) {
      if (!spec.startDate) return null
      const end = new Date(spec.startDate + 'T12:00:00Z')
      end.setUTCDate(end.getUTCDate() + spec.days - 1)
      const d = await get('https://api.open-meteo.com/v1/forecast', {
        latitude: dest.lat,
        longitude: dest.lon,
        start_date: spec.startDate,
        end_date: end.toISOString().slice(0, 10),
        daily: 'temperature_2m_max,temperature_2m_min',
        timezone: 'auto',
      })
      const daily = d.daily
      if (
        !Array.isArray(daily?.time) ||
        daily.time.length !== spec.days ||
        ![daily.temperature_2m_min, daily.temperature_2m_max].every(
          (v) => Array.isArray(v) && v.length === spec.days && v.every(Number.isFinite),
        )
      )
        return null
      return {
        dates: daily.time,
        lowC: daily.temperature_2m_min,
        highC: daily.temperature_2m_max,
        source: 'Open-Meteo',
      }
    },
    async rate(currency) {
      if (currency === 'USD') return 1
      const d = await jsonFetch(USD_RATES_URL, { signal }, fetcher)
      const rate = d.rates?.[currency]
      if (!Number.isFinite(rate) || rate <= 0)
        throw new PlannerError('Exchange rate unavailable for ' + currency + '.')
      return rate
    },
    async photos(query) {
      if (!env.UNSPLASH_ACCESS_KEY) return []
      const d = await get('https://api.unsplash.com/search/photos', {
        query,
        per_page: 10,
        orientation: 'landscape',
        client_id: env.UNSPLASH_ACCESS_KEY,
      })
      return (d.results || [])
        .map((x) => ({ urls: { regular: x.urls?.regular, full: x.urls?.full } }))
        .filter((x) => x.urls.regular?.startsWith('https://images.unsplash.com/'))
    },
  }
}
