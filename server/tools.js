import { array, changes, check, choice, integer, object, PlannerError, string } from './schema.js'
import {
  createDailyItinerary,
  detectScheduleConflicts,
  distanceKm,
  optimizeDailyRoute,
} from './schedule.js'
import { calculateTripBudget, PARTY, PRESETS } from '../shared/budget.js'

/** @param {{spec:any,destination:any,api:any,previous?:any,lockedDay?:number,request?:string,scope?:any,readOnly?:boolean,log?:(entry:object)=>void}} options */
export function createRegistry({
  spec,
  destination,
  api,
  previous,
  lockedDay,
  request = '',
  scope,
  readOnly = false,
  log = () => {},
}) {
  const data = previous?.tripData?.tripData
  const catalog = new Map(),
    keys = new Map(),
    cache = new Map()
  const baselineWarnings = new Set()
  let calls = 0
  const byKey = (key) => {
    const p = catalog.get(key)
    if (!p) throw new PlannerError('Unknown place key. Use a research tool.')
    return p
  }
  function register(p) {
    if (!keys.has(p.id)) {
      const key = 'p' + (catalog.size + 1)
      keys.set(p.id, key)
      catalog.set(key, p)
    }
    return keys.get(p.id)
  }
  const memo = (key, fn) => {
    if (!cache.has(key))
      cache.set(
        key,
        Promise.resolve()
          .then(fn)
          .catch((e) => {
            cache.delete(key)
            throw e
          }),
      )
    return cache.get(key)
  }
  async function find(kind) {
    const places = await memo(kind, async () => {
      try {
        return await api.places(destination, kind)
      } catch (e) {
        baselineWarnings.add('The ' + kind + ' search provider was unavailable.')
        throw e
      }
    })
    if (!places.length)
      baselineWarnings.add('No ' + kind + ' results were available in the destination search area.')
    return places.map((p) => ({
      key: register(p),
      name: p.name,
      category: p.category,
      lat: p.geoCoordinates.latitude,
      lon: p.geoCoordinates.longitude,
    }))
  }
  const weather = () =>
    memo('weather', async () => {
      try {
        return await api.weather(destination, spec)
      } catch {
        return null
      }
    })
  const rate = () => memo('rate', () => api.rate(spec.currency || 'USD'))
  const budget = async (selected) =>
    calculateTripBudget(
      selected,
      spec.days,
      spec.travelers || PARTY[spec.traveler],
      spec.currency || 'USD',
      await rate(),
    )
  const route = (places, mode) =>
    memo('route/' + mode + '/' + places.map((p) => p.id).join('|'), () => api.route(places, mode))
  function savedDay(day) {
    const current = data?.itinerary?.[day - 1]
    if (!current) throw new PlannerError('That day does not exist.')
    return {
      day,
      route: current.route || null,
      stops: current.activities.map((a) => {
        let key = null
        if (a.placeId && a.geoCoordinates)
          key = register({
            id: a.placeId,
            name: a.placeName,
            address: a.placeDetails,
            geoCoordinates: a.geoCoordinates,
            kind: a.kind,
            openingHours: a.openingHours || '',
            category: a.kind,
          })
        return { key, name: a.placeName, minutes: a.durationMinutes || null }
      }),
    }
  }
  async function propose(edit) {
    if (readOnly)
      throw new PlannerError(
        scope?.mode === 'question'
          ? 'This request is a question about the trip.'
          : 'Only the trip owner can edit this itinerary.',
        403,
      )
    const days = edit.days || []
    const touched = new Set(days.map((d) => d.day))
    if (!previous && touched.size !== spec.days)
      throw new PlannerError('Supply a day for every requested day.')
    if (days.length !== touched.size || days.some((d) => d.day > spec.days))
      throw new PlannerError('Invalid or repeated day number.')
    if (
      lockedDay &&
      (touched.size !== 1 || !touched.has(lockedDay) || Object.keys(edit).some((k) => k !== 'days'))
    )
      throw new PlannerError('Only change Day ' + lockedDay + '.')
    if (scope?.mode === 'change') {
      if (Object.keys(edit).some((key) => !scope.sections.includes(key)))
        throw new PlannerError('Limit the edit to the requested sections.')
      if (scope.days.length && days.some((day) => !scope.days.includes(day.day)))
        throw new PlannerError('Limit the edit to the requested days.')
    }
    if (previous && !lockedDay) {
      const mentioned = [...request.matchAll(/\bday\s+(\d+)\b/gi)].map((m) => Number(m[1]))
      if (/\blast day\b/i.test(request)) mentioned.push(spec.days)
      if (/\bfirst day\b/i.test(request)) mentioned.push(1)
      if (mentioned.length && days.some((d) => !mentioned.includes(d.day)))
        throw new PlannerError('Only change the days named by the traveler.')
    }
    if (previous && edit.cap !== undefined && edit.cap !== spec.cap) {
      const amounts = (request.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []).map(Number)
      if (!amounts.includes(edit.cap))
        throw new PlannerError('Ask the traveler for the new spending limit.')
    }
    if (!days.length && !edit.hotels && !edit.budget && !edit.cap)
      throw new PlannerError('No changes supplied.')
    const warnings = new Set([
      ...(data?.warnings || []).filter((w) => !days.some((d) => w.startsWith('Day ' + d.day + ' '))),
      ...baselineWarnings,
    ])
    const chosenTier = edit.budget || spec.budget
    const cap = edit.cap ?? spec.cap
    if (
      !previous &&
      ((edit.cap !== undefined && edit.cap !== spec.cap) || (edit.budget && edit.budget !== spec.budget))
    )
      throw new PlannerError('Respect the submitted budget and cap.')
    const estimate = await budget(chosenTier)
    if (cap && estimate.total > cap)
      throw new PlannerError(
        'The estimated ' +
          estimate.currency +
          ' ' +
          estimate.total +
          ' exceeds the cap of ' +
          cap +
          '. Adjust the spending tier, duration, group size or limit.',
      )
    const itinerary = data?.itinerary?.slice() || []
    for (let offset = 0; offset < days.length; offset += 3) {
      await Promise.all(
        days.slice(offset, offset + 3).map(async (draft) => {
          itinerary[draft.day - 1] = await createDailyItinerary(draft, byKey, spec, route, warnings)
        }),
      )
    }
    const legacy = previous && previous.planner?.schemaVersion !== 2
    if (legacy) {
      detectScheduleConflicts(
        itinerary.filter((_, index) => touched.has(index + 1)),
        itinerary.filter((_, index) => !touched.has(index + 1)),
      )
    } else detectScheduleConflicts(itinerary)
    const hotels = edit.hotels
      ? [...new Set(edit.hotels)].map((key) => {
          const p = byKey(key)
          if (p.kind !== 'hotel') throw new PlannerError('Hotel selection contains a non-hotel.')
          return {
            placeId: p.id,
            hotelName: p.name,
            hotelAddress: p.address,
            description: p.category,
            geoCoordinates: p.geoCoordinates,
          }
        })
      : data?.hotels || []
    if (spec.diet) warnings.add('Confirm dietary requirements with the restaurant.')
    if (spec.accommodation) warnings.add('Confirm requested amenities directly with the hotel.')
    if (!hotels.length) warnings.add('No hotel recommendation selected.')
    const forecast = await weather()
    if (!forecast) warnings.add('Trip-date weather unavailable.')
    if (legacy) warnings.add('Untouched legacy recommendations have unverified sources and schedules.')
    const result = {
      ...data,
      location: destination.formatted,
      destination,
      duration: spec.days + ' Days',
      budget: chosenTier,
      group_size: spec.traveler,
      itinerary,
      hotels,
      notes: 'Confirm opening hours, admission prices and room availability before booking.',
      warnings: [...warnings],
      budgetEstimate: estimate,
      weather: forecast,
      sources: [
        'Geoapify / OpenStreetMap',
        'TripCortex budget allowances',
        ...(forecast ? ['Open-Meteo'] : []),
        ...(spec.currency && spec.currency !== 'USD' ? ['ExchangeRate-API'] : []),
      ],
    }
    return { result, spec: { ...spec, budget: chosenTier, ...(cap ? { cap } : {}) } }
  }
  const empty = object({}),
    placeKey = object({ key: string(10) }),
    pair = object({ from: string(10), to: string(10) })
  const routeKeys = object({ keys: array(string(10), 5, 2) })
  const previewBudget = object({ tier: choice(Object.keys(PRESETS)) }, [])
  const componentCost =
    (key) =>
    async ({ tier }) => {
      const estimate = await budget(tier || spec.budget)
      return { currency: estimate.currency, amount: estimate.breakdown[key], basis: estimate.basis }
    }
  const definitions = {
    getDestinationInformation: ['Read verified destination.', empty, () => destination],
    searchAttractions: ['Find nearby sights and parks.', empty, () => find('attraction')],
    searchRestaurants: ['Find nearby restaurants.', empty, () => find('restaurant')],
    searchHotels: ['Find nearby hotels.', empty, () => find('hotel')],
    getPlaceDetails: ['Read details and available opening hours.', placeKey, ({ key }) => byKey(key)],
    getPlaceCoordinates: [
      'Read verified coordinates.',
      placeKey,
      ({ key }) => byKey(key).geoCoordinates,
    ],
    calculateDistance: [
      'Straight-line distance in km.',
      pair,
      ({ from, to }) => ({ km: distanceKm(byKey(from).geoCoordinates, byKey(to).geoCoordinates) }),
    ],
    getRoute: [
      'Look up route distance and travel minutes for ordered stops.',
      routeKeys,
      ({ keys }) => route(keys.map(byKey), spec.transport || 'walk'),
    ],
    calculateTravelTime: [
      'Return travel minutes for each leg and the whole journey.',
      routeKeys,
      async ({ keys }) => {
        const { minutes } = await route(keys.map(byKey), spec.transport || 'walk')
        return { legs: minutes, totalMinutes: minutes.reduce((a, b) => a + b, 0) }
      },
    ],
    optimizeDailyRoute: [
      'Order a set of stops by proximity starting from the first stop.',
      routeKeys,
      ({ keys }) => ({
        keys: optimizeDailyRoute(keys.map((key) => ({ key, place: byKey(key) }))).map((s) => s.key),
      }),
    ],
    estimateAccommodationCost: [
      'Estimate accommodation allowance for the party.',
      previewBudget,
      componentCost('hotel'),
    ],
    estimateFoodCost: ['Estimate food allowance for the party.', previewBudget, componentCost('food')],
    estimateTransportationCost: [
      'Estimate local transportation allowance for the party.',
      previewBudget,
      componentCost('transport'),
    ],
    checkBudgetConstraints: [
      'Compare a tier estimate with the declared spending limit.',
      previewBudget,
      async ({ tier }) => {
        const estimate = await budget(tier || spec.budget)
        return {
          estimate,
          cap: spec.cap ?? null,
          withinLimit: spec.cap ? estimate.total <= spec.cap : null,
        }
      },
    ],
    getWeatherForecast: ['Read weather for requested dates.', empty, weather],
    getCurrencyExchangeRate: [
      'Read USD conversion for trip currency.',
      empty,
      async () => ({ rate: await rate(), currency: spec.currency || 'USD' }),
    ],
    calculateTripBudget: [
      'Estimate accommodation, food, activities and local transport for all travelers.',
      empty,
      () => budget(spec.budget),
    ],
    getDay: [
      'Inspect one saved day and its route.',
      object({ day: integer(1, 10) }),
      ({ day }) => savedDay(day),
    ],
    proposeChanges: [
      'Create or replace listed days, hotels or budgets after validating routes and cost. Omit unchanged fields.',
      changes,
      propose,
    ],
  }
  return {
    declarations: Object.entries(definitions)
      .filter(([n]) => !(readOnly && n === 'proposeChanges'))
      .map(([name, [description, parametersJsonSchema]]) => ({
        name,
        description,
        parametersJsonSchema,
      })),
    async run(name, args) {
      if (++calls > 40) throw new PlannerError('Planner tool limit reached.')
      if (!Object.hasOwn(definitions, name)) throw new PlannerError('Unknown planner tool.')
      const [, schema, fn] = definitions[name]
      const start = Date.now()
      try {
        check(schema, args, name)
        const value = await fn(args)
        log({ tool: name, ms: Date.now() - start, ok: true })
        return value
      } catch (e) {
        log({ tool: name, ms: Date.now() - start, ok: false })
        throw e
      }
    },
  }
}
