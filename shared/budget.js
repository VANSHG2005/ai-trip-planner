// Per-person, per-day USD assumptions used by the original budget worksheet.
export const PRESETS = {
  Cheap: { hotel: 25, food: 15, activities: 10, transport: 5 },
  Moderate: { hotel: 80, food: 40, activities: 25, transport: 15 },
  Luxury: { hotel: 250, food: 120, activities: 80, transport: 50 },
}
export const PARTY = { 1: 1, '2 People': 2, '3 to 5 People': 4, '5 to 10 People': 8 }
export function calculateTripBudget(tier, days, travelers, currency = 'USD', rate = 1) {
  const breakdown = Object.fromEntries(
    Object.entries(PRESETS[tier]).map(([key, daily]) => [
      key,
      Math.round(daily * days * travelers * rate * 100) / 100,
    ]),
  )
  return {
    currency,
    travelers,
    days,
    breakdown,
    total: Math.round(Object.values(breakdown).reduce((a, b) => a + b, 0) * 100) / 100,
    basis:
      'TripCortex daily allowances per person. Includes local transport. Excludes travel to destination and booking fees.',
  }
}
