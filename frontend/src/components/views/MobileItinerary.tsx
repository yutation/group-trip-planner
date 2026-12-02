import { Lock, Sparkles } from 'lucide-react'
import { EvalBadge, WeatherChip } from '@/components/common'
import { cn, fmtDate, fmtRange } from '@/lib/utils'
import { useTrip } from '@/store/trip'

/** Compact, read-first itinerary for phones during the trip. */
export function MobileItinerary() {
  const { snap, idx, weather, evaluations, select } = useTrip()
  if (!snap || !idx) return null
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: snap.trip.timezone }).format(new Date())
  return (
    <div className="p-3 space-y-5">
      {idx.dates.map((d) => {
        const slots = snap.slots.filter((s) => s.date === d).sort((a, b) => a.start_time.localeCompare(b.start_time))
        const items = snap.items.filter((i) => i.local_date === d).sort((a, b) => a.local_start.localeCompare(b.local_start))
        return (
          <section key={d} aria-label={fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}>
            <h2 className={cn('sticky top-0 z-10 -mx-3 px-3 py-1.5 bg-canvas/95 backdrop-blur font-semibold', d === today && 'text-accent')}>
              {fmtDate(d, { weekday: 'long', month: 'short', day: 'numeric' })}{d === today && ' · today'}
              {idx.holidays.get(d) && <span className="ml-2 text-xs font-normal text-warn">{idx.holidays.get(d)}</span>}
            </h2>
            <ol className="mt-1 space-y-1.5">
              {items.map((i) => {
                const a = idx.activity.get(i.activity_id)
                const ev = evaluations[i.id]
                return (
                  <li key={i.id}>
                    <button onClick={() => select({ kind: 'item', id: i.id })} className="w-full text-left rounded-lg border border-line bg-surface px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className="w-24 shrink-0 text-xs text-muted tabular-nums">{i.time_flexible ? '≈ ' : ''}{fmtRange(i.local_start, i.local_end)}</span>
                        <span className={cn('flex-1 text-sm font-medium', i.status === 'skipped' && 'line-through')}>{a?.title}</span>
                        {i.locked && <Lock className="size-3.5 text-muted" aria-label="Locked" />}
                      </div>
                      {(ev && ev.status !== 'eligible') || i.notes ? (
                        <div className="mt-1 pl-26 flex flex-wrap items-center gap-2">
                          {ev && ev.status !== 'eligible' && <EvalBadge status={ev.status} />}
                          {i.notes && <span className="text-xs text-muted truncate">{i.notes}</span>}
                        </div>
                      ) : null}
                    </button>
                  </li>
                )
              })}
              {items.length === 0 && <li className="text-sm text-muted px-1">Nothing planned yet.</li>}
            </ol>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {slots.map((s) => (
                <button key={s.id} onClick={() => select({ kind: 'slot', id: s.id })}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-1 text-xs text-muted">
                  <Sparkles className="size-3" />{s.name}
                  <WeatherChip w={weather?.slots.find((w) => w.slot_id === s.id)} compact />
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
