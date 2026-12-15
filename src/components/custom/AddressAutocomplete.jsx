import { useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'
import { lookup } from '@/lib/planner'

export default function AddressAutocomplete({ onPlaceSelect, selected = '' }) {
  const [query, setQuery] = useState(selected)
  const [results, setResults] = useState([])
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (query.trim().length < 2 || query === selected) {
      setResults([])
      setMessage('')
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const places = await lookup('destination', query, controller.signal)
        if (controller.signal.aborted) return
        setResults(places)
        setMessage(places.length ? '' : 'No destinations found.')
      } catch {
        if (!controller.signal.aborted) setMessage('Destination search unavailable. Try again.')
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, selected])
  return (
    <div>
      <Input
        aria-label="Destination"
        placeholder="Search a city or destination"
        value={query}
        maxLength={300}
        onChange={(e) => {
          setResults([])
          setQuery(e.target.value)
          onPlaceSelect(null)
        }}
      />
      <p role="status" className="text-xs text-muted-foreground">
        {message}
      </p>
      {results.map((p) => (
        <button
          type="button"
          key={p.formatted + p.lat + p.lon}
          className="block w-full p-2 text-left hover:bg-muted"
          onClick={() => {
            setQuery(p.formatted)
            setResults([])
            onPlaceSelect({ properties: p })
          }}
        >
          {p.formatted}
        </button>
      ))}
    </div>
  )
}
