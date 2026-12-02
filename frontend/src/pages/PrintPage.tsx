import { Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import * as api from '@/api/endpoints'
import type { ItemEvaluation, Snapshot, WeatherSummary } from '@/api/types'
import { Button, Spinner } from '@/components/ui'
import { WEATHER } from '@/lib/labels'
import { buildIndex, fmtDate, fmtRange } from '@/lib/utils'

/** Print-friendly itinerary (use the browser's Print → Save as PDF). */
export default function PrintPage() {
  const { tripId = '' } = useParams()
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [evals, setEvals] = useState<Record<string, ItemEvaluation>>({})
  const [weather, setWeather] = useState<WeatherSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api.trips.snapshot(tripId).then(setSnap).catch((e) => setError(e.message))
    api.itinerary.evaluation(tripId).then((l) => setEvals(Object.fromEntries(l.map((e) => [e.item_id, e])))).catch(() => undefined)
    api.weather.get(tripId).then(setWeather).catch(() => undefined)
  }, [tripId])
  if (error) return <p className="p-6 text-danger">{error}</p>
  if (!snap) return <div className="p-6"><Spinner /></div>
  const idx = buildIndex(snap)
  const scheduled = new Set(snap.items.map((i) => i.activity_id))
  const open = snap.activities.filter((a) => !a.archived && !scheduled.has(a.id) && a.priority !== 'optional')
  const s = snap.trip.settings as { arrival?: { note?: string }; departure?: { note?: string } }
  return (
    <div className="mx-auto max-w-3xl p-6 bg-white text-black min-h-full print:p-0">
      <div className="no-print mb-6 flex items-center gap-2">
        <Link to={`/trips/${tripId}`} className="text-sm text-accent underline">Back to planner</Link>
        <Button variant="primary" className="ml-auto" onClick={() => window.print()}><Printer className="size-4" />Print / Save PDF</Button>
      </div>
      <h1 className="text-2xl font-bold">{snap.trip.name}</h1>
      <p className="text-sm text-gray-600">
        {fmtDate(snap.trip.start_date, { weekday: 'long', month: 'long', day: 'numeric' })} – {fmtDate(snap.trip.end_date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
        {' · '}{snap.trip.timezone}{snap.trip.base_name && ` · ${snap.trip.base_name}`}
      </p>
      {(s.arrival?.note || s.departure?.note) && <p className="text-sm text-gray-600 mt-1">Arrival: {s.arrival?.note || '—'} · Departure: {s.departure?.note || '—'}</p>}
      {idx.dates.map((d) => {
        const items = snap.items.filter((i) => i.local_date === d && i.status !== 'skipped').sort((a, b) => a.local_start.localeCompare(b.local_start))
        const daySlots = snap.slots.filter((x) => x.date === d)
        const wx = daySlots.map((x) => weather?.slots.find((w) => w.slot_id === x.id)).filter(Boolean)
        return (
          <section key={d} className="mt-6 break-inside-avoid">
            <h2 className="text-lg font-semibold border-b border-gray-300 pb-1">
              {fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}
              {idx.holidays.get(d) && <span className="ml-2 text-sm font-normal text-gray-600">({idx.holidays.get(d)})</span>}
            </h2>
            {wx.length > 0 && <p className="text-xs text-gray-600 mt-1">Weather plan: {wx.map((w) => WEATHER[w!.effective].label + (w!.effective_source === 'override' ? ' (set by group)' : '')).join(' / ')}</p>}
            {items.length === 0 ? <p className="text-sm text-gray-500 mt-2">Nothing planned.</p> : (
              <table className="w-full mt-2 text-sm">
                <tbody>
                  {items.map((i) => {
                    const a = idx.activity.get(i.activity_id)
                    const p = a?.place_id ? idx.place.get(a.place_id) : undefined
                    const warns = evals[i.id]?.reasons.filter((r) => r.severity === 'warn' || r.severity === 'block') ?? []
                    return (
                      <tr key={i.id} className="align-top border-b border-gray-100">
                        <td className="py-1.5 pr-4 w-36 whitespace-nowrap tabular-nums">{i.time_flexible ? '≈ ' : ''}{fmtRange(i.local_start, i.local_end)}</td>
                        <td className="py-1.5">
                          <div className="font-medium">{a?.title}{i.locked ? ' 🔒' : ''}</div>
                          {p && <div className="text-gray-600">{p.name}{p.address ? `, ${p.address}` : ''}</div>}
                          {i.notes && <div className="text-gray-700">{i.notes}</div>}
                          {warns.map((w, n) => <div key={n} className="text-xs text-gray-600">⚠ {w.message}</div>)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </section>
        )
      })}
      {open.length > 0 && (
        <section className="mt-8 break-inside-avoid">
          <h2 className="text-lg font-semibold border-b border-gray-300 pb-1">Ideas not scheduled yet</h2>
          <ul className="mt-2 text-sm list-disc pl-5">{open.map((a) => <li key={a.id}>{a.title}</li>)}</ul>
        </section>
      )}
      <p className="mt-8 text-xs text-gray-500">Times are estimates unless marked otherwise. Opening hours and weather may change — check before you go.</p>
    </div>
  )
}
