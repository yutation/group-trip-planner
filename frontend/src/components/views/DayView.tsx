import { ChevronLeft, ChevronRight, Lock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { EvalBadge, WeatherChip } from '@/components/common'
import { IconButton } from '@/components/ui'
import { cn, fmtDate, fmtRange, minutesOf } from '@/lib/utils'
import { useTrip } from '@/store/trip'

const START_H = 6
const END_H = 24
const PX_PER_MIN = 1.1

/** Calendar-style timeline for one day: slots as bands, items placed by time. */
export function DayView({ initialDate }: { initialDate: string | null }) {
  const { snap, idx, weather, evaluations, selection, select } = useTrip()
  const [day, setDay] = useState(initialDate ?? idx?.dates[0] ?? '')
  useEffect(() => {
    if (initialDate) setDay(initialDate)
  }, [initialDate])
  if (!snap || !idx) return null
  const i = idx.dates.indexOf(day)
  const slots = snap.slots.filter((s) => s.date === day)
  const items = snap.items.filter((it) => it.local_date === day).sort((a, b) => a.local_start.localeCompare(b.local_start))
  const top = (hms: string) => (minutesOf(hms) - START_H * 60) * PX_PER_MIN

  // Lay out overlapping items side by side.
  const cols: { end: number }[] = []
  const lane = new Map<string, number>()
  for (const it of items) {
    const s = minutesOf(it.local_start)
    let c = cols.findIndex((x) => x.end <= s)
    if (c === -1) {
      cols.push({ end: 0 })
      c = cols.length - 1
    }
    cols[c].end = minutesOf(it.local_end)
    lane.set(it.id, c)
  }
  const lanes = Math.max(1, cols.length)

  return (
    <div className="p-3">
      <div className="flex items-center gap-2 mb-3">
        <IconButton label="Previous day" disabled={i <= 0} onClick={() => setDay(idx.dates[i - 1])}><ChevronLeft className="size-4" /></IconButton>
        <h2 className="font-semibold">{fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
        <IconButton label="Next day" disabled={i >= idx.dates.length - 1} onClick={() => setDay(idx.dates[i + 1])}><ChevronRight className="size-4" /></IconButton>
        {idx.holidays.get(day) && <span className="text-xs text-warn">{idx.holidays.get(day)}</span>}
      </div>
      <div className="relative rounded-lg border border-line bg-surface" style={{ height: (END_H - START_H) * 60 * PX_PER_MIN }}>
        {Array.from({ length: END_H - START_H }, (_, h) => (
          <div key={h} className="absolute inset-x-0 border-t border-line/70" style={{ top: h * 60 * PX_PER_MIN }}>
            <span className="absolute -top-2 left-1 bg-surface px-1 text-[10px] text-faint">{fmtRange(`${START_H + h}:00`, null).split('–')[0]}</span>
          </div>
        ))}
        {slots.map((s) => (
          <button key={s.id} onClick={() => select({ kind: 'slot', id: s.id })}
            className={cn('absolute left-14 right-2 rounded-md border border-dashed text-left px-2 py-1',
              selection?.id === s.id ? 'border-accent bg-accent-soft/40' : 'border-line-strong bg-raised/60')}
            style={{ top: top(s.start_time), height: Math.max(20, (minutesOf(s.end_time) - minutesOf(s.start_time)) * PX_PER_MIN) }}>
            <span className="flex items-center gap-1 text-[11px] text-muted">
              {s.name} {s.is_locked && <Lock className="size-3" />} <WeatherChip w={weather?.slots.find((w) => w.slot_id === s.id)} compact />
            </span>
          </button>
        ))}
        {items.map((it) => {
          const a = idx.activity.get(it.activity_id)
          const l = lane.get(it.id) ?? 0
          const ev = evaluations[it.id]
          return (
            <button key={it.id} onClick={() => select({ kind: 'item', id: it.id })}
              className={cn('absolute rounded-md border px-2 py-1 text-left shadow-sm overflow-hidden bg-surface',
                selection?.id === it.id ? 'border-accent ring-1 ring-accent' : 'border-line-strong', it.locked && 'bg-amber-50 dark:bg-amber-950/40')}
              style={{
                top: top(it.local_start) + 18,
                height: Math.max(26, (minutesOf(it.local_end) - minutesOf(it.local_start)) * PX_PER_MIN - 4),
                left: `calc(4.5rem + (100% - 5.5rem) * ${l / lanes})`,
                width: `calc((100% - 5.5rem) / ${lanes} - 4px)`,
              }}>
              <div className="text-xs font-medium truncate">{a?.title}</div>
              <div className="text-[10px] text-muted">{it.time_flexible ? '≈ ' : ''}{fmtRange(it.local_start, it.local_end)}</div>
              {ev && ev.status !== 'eligible' && <EvalBadge status={ev.status} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}
