import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { plannerRequest } from '@/lib/planner'
import { auth } from '@/service/firebaseConfig'

export default function PlannerDetails({ trip, section, onTripChange }) {
  const [day, setDay] = useState(1)
  const [instruction, setInstruction] = useState('')
  const [stage, setStage] = useState('')
  const pending = useRef(null)
  const data = trip.tripData?.tripData
  const estimate = data?.budgetEstimate
  const own = trip.ownerUid
    ? trip.ownerUid === auth.currentUser?.uid
    : trip.userEmail === auth.currentUser?.email
  const edit = async () => {
    const text = instruction.trim() || 'Regenerate this day with different verified activities.'
    if (pending.current?.text !== text || pending.current?.day !== day)
      pending.current = { text, day, id: crypto.randomUUID() }
    setStage('Reviewing this day')
    try {
      const result = await plannerRequest(
        { action: 'message', id: trip.id, requestId: pending.current.id, day, text },
        setStage,
      )
      onTripChange(result.trip)
      setInstruction('')
      pending.current = null
      toast.success(result.reply)
    } catch (e) {
      toast.error(e.message)
    } finally {
      setStage('')
    }
  }
  const days = data?.itinerary || []
  const showBudget = ['overview', 'budget'].includes(section)
  return (
    <div className="space-y-3 mb-5">
      {estimate && showBudget && (
        <section className="card-premium p-5">
          <h2 className="font-bold">
            Estimated trip budget ·{' '}
            {new Intl.NumberFormat(undefined, { style: 'currency', currency: estimate.currency }).format(
              estimate.total,
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {estimate.travelers} travelers · {estimate.days} days. {estimate.basis}
          </p>
          <dl className="flex flex-wrap gap-5 mt-3 text-sm">
            {Object.entries(estimate.breakdown).map(([key, value]) => (
              <div key={key}>
                <dt className="capitalize">{key}</dt>
                <dd>
                  {estimate.currency} {value.toLocaleString()}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {section === 'overview' && data?.sources && (
        <details className="card-premium p-4 text-sm">
          <summary>Destination research and planning notes</summary>
          <p className="mt-2">
            {data.destination?.formatted} · {data.sources.join(' · ')}
          </p>
          {data.weather?.dates.map((date, i) => (
            <p key={date}>
              {date} · {data.weather.lowC[i]}–{data.weather.highC[i]} °C
            </p>
          ))}
          {data.warnings?.map((w) => (
            <p key={w} className="mt-1">
              {w}
            </p>
          ))}
        </details>
      )}
      {['map', 'itinerary'].includes(section) && days.some((d) => d.route) && (
        <section className="card-premium p-4 text-sm">
          <h2 className="font-bold">Daily routes</h2>
          {days.map(
            (d, i) =>
              d.route && (
                <p key={i} className="mt-2">
                  <a
                    className="text-primary underline"
                    href={
                      /^https:\/\/www\.google\.com\/maps\//.test(d.route.directionsUrl)
                        ? d.route.directionsUrl
                        : undefined
                    }
                    target="_blank"
                    rel="noreferrer"
                  >
                    Day {i + 1} directions
                  </a>
                  {' · '}
                  {d.route.mode} · {d.route.distanceKm} km · {d.route.minutes.reduce((a, b) => a + b, 0)}{' '}
                  min between stops
                </p>
              ),
          )}
        </section>
      )}
      {own && days.length > 0 && ['overview', 'itinerary'].includes(section) && (
        <details className="card-premium p-4 text-sm">
          <summary>Edit or regenerate a day</summary>
          <label className="block mt-3">
            Day{' '}
            <select
              aria-label="Day to edit"
              value={day}
              onChange={(e) => setDay(Number(e.target.value))}
            >
              {days.map((_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
          <input
            className="border rounded-lg p-2 my-2 w-full bg-card"
            aria-label="Requested change"
            placeholder="Replace the lunch stop, or leave blank to regenerate"
            maxLength={1400}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
          <button className="btn-primary px-4 py-2" disabled={!!stage} onClick={edit}>
            {stage || 'Update day'}
          </button>
        </details>
      )}
    </div>
  )
}
