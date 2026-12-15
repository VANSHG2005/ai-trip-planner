import { check, plannedDay, PlannerError } from './schema.js'

export function distanceKm(a, b) {
  const rad = (n) => (n * Math.PI) / 180
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}
export function optimizeDailyRoute(stops) {
  const remaining = stops.slice(1),
    ordered = stops.slice(0, 1)
  while (remaining.length) {
    const from = ordered.at(-1).place.geoCoordinates
    remaining.sort(
      (a, b) => distanceKm(from, a.place.geoCoordinates) - distanceKm(from, b.place.geoCoordinates),
    )
    ordered.push(remaining.shift())
  }
  return ordered
}
const weekdays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
export const clock = (m) =>
  String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')

function openingWindows(rule, date) {
  if (rule === '24/7') return [[0, 1440]]
  if (!rule) return null
  const windows = []
  for (const clause of rule.split(';')) {
    const match = clause
      .trim()
      .match(
        /^(?:(Su|Mo|Tu|We|Th|Fr|Sa)(?:-(Su|Mo|Tu|We|Th|Fr|Sa))?\s+)?([0-2]\d:[0-5]\d)-([0-2]\d:[0-5]\d)$/,
      )
    if (!match || (match[1] && !date)) return null
    const [, first, last, open, close] = match
    if (minutes(close) <= minutes(open) || minutes(close) > 1440) return null
    const weekday = date?.getUTCDay() ?? 0
    const start = weekdays.indexOf(first),
      end = weekdays.indexOf(last || first)
    if (!first || (weekday - start + 7) % 7 <= (end - start + 7) % 7)
      windows.push([minutes(open), minutes(close)])
  }
  return windows.sort((a, b) => a[0] - b[0])
}
export function detectScheduleConflicts(days, preservedDays = []) {
  const ids = new Set(),
    names = new Set()
  for (const day of preservedDays) {
    for (const place of day.activities || []) {
      if (place.placeId) ids.add(place.placeId)
      if (place.placeName) names.add(place.placeName.trim().toLowerCase())
    }
  }
  for (const day of days) {
    if (!day?.activities?.length || day.activities.length > 5)
      throw new PlannerError('Each day needs one to five stops.')
    let end = 0
    for (const a of day.activities) {
      const name = a.placeName.trim().toLowerCase()
      if ((a.placeId && ids.has(a.placeId)) || names.has(name))
        throw new PlannerError('Repeated stop: ' + a.placeName)
      ids.add(a.placeId)
      names.add(name)
      if (a.startMinute == null) continue // Original trips have unscheduled activities.
      if (a.startMinute < end + (a.travelMinutes || 0))
        throw new PlannerError('Overlapping activities in ' + day.day)
      end = a.startMinute + a.durationMinutes
      if (end > 20 * 60 || a.travelMinutes > 90)
        throw new PlannerError('Choose closer or fewer stops in ' + day.day)
    }
  }
}
export async function createDailyItinerary(draft, lookup, spec, route, warnings) {
  const selected = draft.stops.map((s) => ({ place: lookup(s.id), minutes: s.minutes }))
  if (selected.some((s) => s.place.kind === 'hotel'))
    throw new PlannerError('Choose an attraction or restaurant as a stop.')
  const stops = optimizeDailyRoute(selected)
  const mode = spec.transport || 'walk'
  const places = stops.map((s) => s.place)
  const path =
    places.length > 1 ? await route(places, mode) : { minutes: [], distanceKm: 0, source: 'Single stop' }
  const points = places.map((p) => [p.geoCoordinates.latitude, p.geoCoordinates.longitude].join(','))
  const directionsUrl =
    places.length === 1
      ? 'https://www.google.com/maps/search/?api=1&query=' + points[0]
      : 'https://www.google.com/maps/dir/?' +
        new URLSearchParams({
          api: '1',
          origin: points[0],
          destination: points.at(-1),
          waypoints: points.slice(1, -1).join('|'),
          travelmode: { walk: 'walking', drive: 'driving', bicycle: 'bicycling' }[mode],
        })
  let cursor = 9 * 60
  const date = spec.startDate ? new Date(spec.startDate + 'T12:00:00Z') : null
  if (date) date.setUTCDate(date.getUTCDate() + draft.day - 1)
  const activities = stops.map(({ place, minutes: durationMinutes }, i) => {
    const travelMinutes = i ? path.minutes[i - 1] : 0
    cursor += travelMinutes
    const openings = openingWindows(place.openingHours, date)
    if (openings) {
      const window = openings.find(([start, end]) => Math.max(cursor, start) + durationMinutes <= end)
      if (!window) throw new PlannerError('Outside opening hours: ' + place.name)
      cursor = Math.max(cursor, window[0])
    } else warnings.add('Day ' + draft.day + ' has unconfirmed opening hours. Check before visiting.')
    const startMinute = cursor
    cursor += durationMinutes
    return {
      placeId: place.id,
      placeName: place.name,
      placeDetails: place.address || place.category,
      timeSpent: clock(startMinute) + '–' + clock(cursor),
      ticketPricing: 'Price unconfirmed',
      geoCoordinates: place.geoCoordinates,
      startMinute,
      durationMinutes,
      travelMinutes,
      kind: place.kind,
      openingHours: place.openingHours,
    }
  })
  const day = {
    day: 'Day ' + draft.day,
    bestTimeToVisit: clock(activities[0].startMinute) + '–' + clock(cursor),
    activities,
    route: { ...path, mode, directionsUrl },
  }
  detectScheduleConflicts([day])
  return check(plannedDay, day, 'Planned day')
}
