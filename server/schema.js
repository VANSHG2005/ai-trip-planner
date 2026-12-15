import Ajv from 'ajv'
import { PRESETS, PARTY } from '../shared/budget.js'
const ajv = new Ajv({ allErrors: true, format: 'full', ownProperties: true })
export const string = (maxLength = 160) => ({ type: 'string', minLength: 1, maxLength, pattern: '\\S' })
export const integer = (minimum, maximum) => ({ type: 'integer', minimum, maximum })
export const array = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems })
export const object = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
export const choice = (values) => ({ type: 'string', enum: values })
export class PlannerError extends Error {
  constructor(message, status = 422) {
    super(message)
    this.status = status
  }
}
export function check(schema, value, label = 'Input') {
  if (!ajv.validate(schema, value)) {
    const err = ajv.errors[0]
    throw new PlannerError(label + ' ' + (err.dataPath || '') + ' ' + err.message)
  }
  return value
}
export const uid = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,80}$' }
export const tier = choice(Object.keys(PRESETS))
export const specFields = {
  destination: string(300),
  days: integer(1, 10),
  budget: tier,
  traveler: choice(Object.keys(PARTY)),
  travelers: integer(1, 50),
  origin: string(),
  startDate: { type: 'string', format: 'date' },
  cap: { type: 'number', exclusiveMinimum: 0, maximum: 1e9 },
  currency: { type: 'string', pattern: '^[A-Z]{3}$' },
  interests: string(500),
  accommodation: string(200),
  diet: string(200),
  transport: choice(['walk', 'drive', 'bicycle']),
}
export const specSchema = object(specFields, ['destination', 'days', 'budget', 'traveler'])
export const partialSpec = object(specFields, [])
export const planRequest = object({ action: choice(['create']), id: uid, spec: specSchema })
export const parseRequest = object({ action: choice(['parse']), text: string(1400) })
export const messageRequest = object(
  { action: choice(['message']), id: uid, text: string(1400), day: integer(1, 10), requestId: uid },
  ['action', 'id', 'text', 'requestId'],
)
export const intentSchema = object({
  mode: choice(['question', 'change']),
  sections: array(choice(['days', 'hotels', 'budget', 'cap']), 4),
  days: array(integer(1, 10), 10),
})
export const dayDraft = object({
  day: integer(1, 10),
  stops: array(object({ id: string(600), minutes: integer(20, 240) }), 5, 1),
})
export const changes = object(
  { days: array(dayDraft, 10), hotels: array(string(600), 6), budget: tier, cap: specFields.cap },
  [],
)
export const coords = object({
  latitude: { type: 'number', minimum: -90, maximum: 90 },
  longitude: { type: 'number', minimum: -180, maximum: 180 },
})
export const activity = object({
  placeId: string(600),
  placeName: string(300),
  placeDetails: { type: 'string' },
  timeSpent: string(),
  ticketPricing: string(),
  geoCoordinates: coords,
  startMinute: integer(0, 1440),
  durationMinutes: integer(20, 240),
  travelMinutes: integer(0, 1440),
  kind: string(),
  openingHours: { type: 'string' },
})
export const plannedDay = object({
  day: string(),
  bestTimeToVisit: string(),
  activities: array(activity, 5, 1),
  route: object(
    {
      mode: string(),
      source: string(),
      minutes: array(integer(0, 1440), 4),
      distanceKm: { type: 'number', minimum: 0 },
      directionsUrl: { type: 'string', format: 'uri' },
      path: array(coords, 101, 2),
    },
    ['mode', 'source', 'minutes', 'distanceKm', 'directionsUrl'],
  ),
})
export const hotel = object({
  placeId: string(600),
  hotelName: string(300),
  hotelAddress: { type: 'string' },
  description: { type: 'string' },
  geoCoordinates: coords,
})
const money = { type: 'number', minimum: 0 }
export const outputSchema = object({
  location: string(300),
  duration: string(),
  budget: tier,
  group_size: string(),
  destination: object({
    formatted: string(300),
    lat: { type: 'number' },
    lon: { type: 'number' },
    country: { type: 'string' },
  }),
  itinerary: array(plannedDay, 10, 1),
  hotels: array(hotel, 6),
  notes: string(900),
  warnings: array(string(500), 100),
  sources: array(string(200), 12),
  budgetEstimate: object({
    currency: specFields.currency,
    travelers: integer(1, 50),
    days: integer(1, 10),
    breakdown: object({ hotel: money, food: money, activities: money, transport: money }),
    total: money,
    basis: string(450),
  }),
  weather: {
    anyOf: [
      { type: 'null' },
      object({
        dates: array({ type: 'string', format: 'date' }, 10, 1),
        lowC: array({ type: 'number' }, 10, 1),
        highC: array({ type: 'number' }, 10, 1),
        source: choice(['Open-Meteo']),
      }),
    ],
  },
})
