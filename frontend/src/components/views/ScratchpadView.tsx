import { useDroppable } from '@dnd-kit/core'
import { Lightbulb, StickyNote } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react'
import type { Item, Scratch } from '@/api/types'
import { Button, Checkbox, Dialog, Field, Input, Textarea } from '@/components/ui'
import { createScratch, deleteScratch, scratchLabel, updateScratch } from '@/lib/scratchActions'
import { cn, fmtDate, fmtRange, minutesOf } from '@/lib/utils'
import { useTrip } from '@/store/trip'

export const SCRATCH_START_H = 6
export const SCRATCH_END_H = 24
export const SCRATCH_PX_PER_MIN = 0.8
const SNAP = 15
/** Right-hand strip kept free in each column so a new (overlapping) block can always be dragged out. */
const GUTTER_PX = 14
const DAY_MIN = SCRATCH_START_H * 60
const DAY_MAX = SCRATCH_END_H * 60

const snap = (m: number) => Math.round(m / SNAP) * SNAP
const clamp = (m: number, lo = DAY_MIN, hi = DAY_MAX) => Math.max(lo, Math.min(hi, m))
export const toHM = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const top = (m: number) => (m - DAY_MIN) * SCRATCH_PX_PER_MIN

/** Minute of the day for a pointer y inside a day column (used for drops from the ideas library too). */
export function minuteAtY(clientY: number, colTop: number): number {
  return clamp(snap((clientY - colTop) / SCRATCH_PX_PER_MIN + DAY_MIN))
}

type Drag =
  | { mode: 'create'; date: string; anchor: number; start: number; end: number }
  | { mode: 'move' | 'start' | 'end'; id: string; date: string; start: number; end: number; offset: number; moved: boolean; x0: number; y0: number }

/** Side-by-side lanes for overlapping blocks. */
function lanes<T extends { id: string; s: number; e: number }>(list: T[]) {
  const sorted = [...list].sort((a, b) => a.s - b.s || b.e - a.e)
  const out = new Map<string, { lane: number; of: number }>()
  let group: T[] = []
  let groupEnd = -1
  const flush = () => {
    const ends: number[] = []
    const assigned = group.map((x) => {
      let l = ends.findIndex((e) => e <= x.s)
      if (l === -1) { ends.push(x.e); l = ends.length - 1 } else ends[l] = x.e
      return [x.id, l] as const
    })
    for (const [id, l] of assigned) out.set(id, { lane: l, of: ends.length })
    group = []
  }
  for (const x of sorted) {
    if (group.length && x.s >= groupEnd) flush()
    group.push(x)
    groupEnd = Math.max(groupEnd, x.e)
  }
  if (group.length) flush()
  return out
}

export function ScratchpadView({ canEdit }: { canEdit: boolean }) {
  const { snap: trip, idx, selection, select, presence } = useTrip()
  const [drag, setDrag] = useState<Drag | null>(null)
  const [showPlan, setShowPlan] = useState(true)
  const [adding, setAdding] = useState<{ date: string; start: number; end: number } | null>(null)
  const cols = useRef(new Map<string, HTMLDivElement>())
  const handlers = useRef<{ move: (e: { clientX: number; clientY: number }) => void; up: () => void } | null>(null)
  const dragging = drag !== null
  // Track the pointer on the whole window while dragging, so releasing outside the grid still finishes the drag.
  useEffect(() => {
    if (!dragging) return
    const move = (e: PointerEvent) => handlers.current?.move(e)
    const up = () => handlers.current?.up()
    const cancel = () => setDrag(null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [dragging])
  if (!trip || !idx) return null
  const scratch = trip.scratch ?? []
  const byId = new Map(scratch.map((x) => [x.id, x]))

  const colAt = (clientX: number) => {
    for (const [date, el] of cols.current) {
      const r = el.getBoundingClientRect()
      if (clientX >= r.left && clientX <= r.right) return { date, el }
    }
    return null
  }
  const minuteIn = (clientY: number, date: string) => minuteAtY(clientY, cols.current.get(date)!.getBoundingClientRect().top)

  function onColumnDown(e: RPointerEvent<HTMLDivElement>, date: string) {
    if (!canEdit || e.button !== 0 || e.target !== e.currentTarget) return
    const m = minuteIn(e.clientY, date)
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ mode: 'create', date, anchor: m, start: m, end: m + SNAP })
  }

  function onBlockDown(e: RPointerEvent<HTMLElement>, x: Scratch, mode: 'move' | 'start' | 'end') {
    if (e.button !== 0) return
    e.stopPropagation()
    if (!canEdit) return select({ kind: 'scratch', id: x.id })
    const s = minutesOf(x.start_time)
    const en = minutesOf(x.end_time)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDrag({ mode, id: x.id, date: x.date, start: s, end: en, offset: minuteIn(e.clientY, x.date) - s, moved: false, x0: e.clientX, y0: e.clientY })
  }

  function onMove(e: { clientX: number; clientY: number }) {
    if (!drag) return
    if (drag.mode === 'create') {
      const m = minuteIn(e.clientY, drag.date)
      const [a, b] = m >= drag.anchor ? [drag.anchor, Math.max(m, drag.anchor + SNAP)] : [m, drag.anchor + SNAP]
      setDrag({ ...drag, start: a, end: b })
      return
    }
    const moved = drag.moved || Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 4
    if (drag.mode === 'move') {
      const col = colAt(e.clientX)
      const date = col?.date ?? drag.date
      const len = drag.end - drag.start
      const start = clamp(snap(minuteIn(e.clientY, date) - drag.offset), DAY_MIN, DAY_MAX - len)
      setDrag({ ...drag, date, start, end: start + len, moved })
    } else if (drag.mode === 'start') {
      setDrag({ ...drag, start: Math.min(minuteIn(e.clientY, drag.date), drag.end - SNAP), moved })
    } else {
      setDrag({ ...drag, end: Math.max(minuteIn(e.clientY, drag.date), drag.start + SNAP), moved })
    }
  }

  function onUp() {
    const d = drag
    setDrag(null)
    if (!d) return
    if (d.mode === 'create') {
      const end = d.end - d.start <= SNAP ? Math.min(DAY_MAX, d.start + 60) : d.end // a click makes a 1-hour block
      setAdding({ date: d.date, start: d.start, end })
      return
    }
    const x = byId.get(d.id)
    if (!x) return
    if (!d.moved) return select({ kind: 'scratch', id: x.id })
    const patch: Record<string, string> = {}
    if (d.date !== x.date) patch.date = d.date
    if (toHM(d.start) !== x.start_time.slice(0, 5)) patch.start_time = toHM(d.start)
    if (toHM(d.end) !== x.end_time.slice(0, 5)) patch.end_time = toHM(d.end)
    if (Object.keys(patch).length) void updateScratch(x, patch)
  }

  handlers.current = { move: onMove, up: onUp }

  function onKey(e: KeyboardEvent<HTMLDivElement>, x: Scratch) {
    if (!canEdit) return
    const s = minutesOf(x.start_time)
    const en = minutesOf(x.end_time)
    const di = idx!.dates.indexOf(x.date)
    let patch: Record<string, string> | null = null
    if (e.key === 'ArrowUp' && e.shiftKey && en - SNAP > s) patch = { end_time: toHM(en - SNAP) }
    else if (e.key === 'ArrowDown' && e.shiftKey && en + SNAP <= DAY_MAX) patch = { end_time: toHM(en + SNAP) }
    else if (e.key === 'ArrowUp' && s - SNAP >= DAY_MIN) patch = { start_time: toHM(s - SNAP), end_time: toHM(en - SNAP) }
    else if (e.key === 'ArrowDown' && en + SNAP <= DAY_MAX) patch = { start_time: toHM(s + SNAP), end_time: toHM(en + SNAP) }
    else if (e.key === 'ArrowLeft' && di > 0) patch = { date: idx!.dates[di - 1] }
    else if (e.key === 'ArrowRight' && di < idx!.dates.length - 1) patch = { date: idx!.dates[di + 1] }
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      void deleteScratch(x)
      return
    } else if (e.key === 'Enter') {
      select({ kind: 'scratch', id: x.id })
      return
    }
    if (patch) {
      e.preventDefault()
      void updateScratch(x, patch)
    }
  }

  const height = (DAY_MAX - DAY_MIN) * SCRATCH_PX_PER_MIN
  return (
    <div className="p-3 select-none">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <h2 className="font-semibold">Scratchpad</h2>
        <p className="text-xs text-muted">Shared drafts — they don't change the itinerary until you move them there.
          {canEdit && ' Drag on empty space to add, drag a block to move, drag its edges to resize, or drop an idea from the left.'}</p>
        <div className="ml-auto"><Checkbox label={<span className="text-xs">Show itinerary</span>} checked={showPlan} onChange={setShowPlan} /></div>
      </div>
      <div className="flex">
        <div className="w-12 shrink-0 pt-8 relative" aria-hidden style={{ height: height + 32 }}>
          {Array.from({ length: SCRATCH_END_H - SCRATCH_START_H }, (_, h) => (
            <span key={h} className="absolute right-1 text-[10px] text-faint -translate-y-1/2" style={{ top: 32 + h * 60 * SCRATCH_PX_PER_MIN }}>
              {fmtRange(`${SCRATCH_START_H + h}:00`, null).split('–')[0]}
            </span>
          ))}
        </div>
        <div className="flex gap-1.5 flex-1 min-w-0">
          {idx.dates.map((d) => (
            <DayColumn key={d} date={d} height={height} cols={cols}
              onDown={(e) => onColumnDown(e, d)} canEdit={canEdit}>
              {showPlan && trip.items.filter((i) => i.local_date === d && i.status !== 'skipped').map((i) => <Ghost key={i.id} item={i} />)}
              <Blocks date={d} scratch={scratch} drag={drag} selectedId={selection?.kind === 'scratch' ? selection.id : null}
                onBlockDown={onBlockDown} onKey={onKey} canEdit={canEdit}
                viewers={(id) => presence.filter((p) => p.user_id !== trip.me.id && p.viewing === `scratch:${id}`).map((p) => p.display_name)} />
              {drag?.mode === 'create' && drag.date === d && (
                <div className="absolute inset-x-1 rounded-md border-2 border-dashed border-accent bg-accent-soft/50 pointer-events-none"
                  style={{ top: top(drag.start), height: (drag.end - drag.start) * SCRATCH_PX_PER_MIN }}>
                  <span className="text-[10px] px-1 text-accent font-medium">{fmtRange(toHM(drag.start), toHM(drag.end))}</span>
                </div>
              )}
            </DayColumn>
          ))}
        </div>
      </div>
      {adding && <AddDraftDialog draft={adding} onClose={() => setAdding(null)} />}
    </div>
  )
}

function DayColumn({ date, height, cols, onDown, canEdit, children }: {
  date: string
  height: number
  cols: React.MutableRefObject<Map<string, HTMLDivElement>>
  onDown: (e: RPointerEvent<HTMLDivElement>) => void
  canEdit: boolean
  children: React.ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `scratchday:${date}`, disabled: !canEdit })
  const holiday = useTrip((s) => s.idx?.holidays.get(date))
  // A stable ref: a new callback each render would make dnd-kit drop and re-measure the column mid-drag.
  const ref = useCallback((el: HTMLDivElement | null) => {
    setNodeRef(el)
    if (el) cols.current.set(date, el)
    else cols.current.delete(date)
  }, [setNodeRef, cols, date])
  return (
    <div className="flex-1 min-w-[112px]">
      <div className="h-8 text-xs font-medium flex items-baseline gap-1 px-1">
        {fmtDate(date)}{holiday && <span className="text-[10px] text-warn truncate">{holiday}</span>}
      </div>
      <div
        ref={ref}
        data-date={date}
        onPointerDown={onDown}
        className={cn('relative rounded-md border bg-surface', isOver ? 'border-accent bg-accent-soft/30' : 'border-line', canEdit && 'cursor-crosshair')}
        style={{
          height,
          backgroundImage: `repeating-linear-gradient(to bottom, var(--color-line) 0 1px, transparent 1px ${60 * SCRATCH_PX_PER_MIN}px)`,
        }}
        aria-label={`Scratchpad for ${fmtDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}`}
      >
        {children}
      </div>
    </div>
  )
}

function Ghost({ item }: { item: Item }) {
  const title = useTrip((s) => s.idx?.activity.get(item.activity_id)?.title)
  const s = minutesOf(item.local_start)
  const e = minutesOf(item.local_end)
  if (e <= DAY_MIN || s >= DAY_MAX) return null
  return (
    <div className="absolute left-0.5 right-0.5 rounded border border-dashed border-line-strong bg-raised/70 px-1 pointer-events-none overflow-hidden"
      style={{ top: top(clamp(s)), height: Math.max(12, (clamp(e) - clamp(s)) * SCRATCH_PX_PER_MIN) }} title={`Itinerary: ${title}`}>
      <span className="text-[10px] text-faint leading-tight">In plan: {title}</span>
    </div>
  )
}

function Blocks({ date, scratch, drag, selectedId, onBlockDown, onKey, canEdit, viewers }: {
  date: string
  scratch: Scratch[]
  drag: Drag | null
  selectedId: string | null
  onBlockDown: (e: RPointerEvent<HTMLElement>, x: Scratch, mode: 'move' | 'start' | 'end') => void
  onKey: (e: KeyboardEvent<HTMLDivElement>, x: Scratch) => void
  canEdit: boolean
  viewers: (id: string) => string[]
}) {
  // Apply the live drag preview, then lay out overlapping blocks side by side.
  const shown = useMemo(() => scratch.map((x) => {
    if (drag && drag.mode !== 'create' && drag.id === x.id) return { x, date: drag.date, s: drag.start, e: drag.end, dragging: true }
    return { x, date: x.date, s: minutesOf(x.start_time), e: minutesOf(x.end_time), dragging: false }
  }).filter((b) => b.date === date), [scratch, drag, date])
  const layout = lanes(shown.map((b) => ({ id: b.x.id, s: b.s, e: b.e })))
  return (
    <>
      {shown.map(({ x, s, e, dragging }) => {
        const l = layout.get(x.id) ?? { lane: 0, of: 1 }
        const linked = !!x.activity_id
        const others = viewers(x.id)
        return (
          <div key={x.id} role="button" tabIndex={0} aria-label={`Draft ${scratchLabel(x)}, ${fmtRange(toHM(s), toHM(e))}`}
            onPointerDown={(ev) => onBlockDown(ev, x, 'move')} onKeyDown={(ev) => onKey(ev, x)}
            className={cn('absolute rounded-md border px-1.5 py-0.5 overflow-hidden shadow-sm touch-none',
              linked ? 'bg-accent-soft border-accent/40' : 'bg-amber-50 border-amber-300 dark:bg-amber-950/40 dark:border-amber-700',
              selectedId === x.id && 'ring-2 ring-accent', dragging && 'opacity-80 shadow-lg z-10', canEdit ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer')}
            style={{ top: top(s), height: Math.max(14, (e - s) * SCRATCH_PX_PER_MIN - 1),
                     left: `calc((100% - ${GUTTER_PX}px) * ${l.lane / l.of} + 2px)`, width: `calc((100% - ${GUTTER_PX}px) / ${l.of} - 4px)` }}>
            {canEdit && <span className="absolute inset-x-0 top-0 h-1.5 cursor-ns-resize" onPointerDown={(ev) => onBlockDown(ev, x, 'start')} aria-hidden />}
            <div className="flex items-start gap-1 text-[11px] leading-tight">
              {linked ? <Lightbulb className="size-3 shrink-0 mt-px text-accent" aria-label="Idea" /> : <StickyNote className="size-3 shrink-0 mt-px text-amber-600" aria-label="Note" />}
              <span className="font-medium truncate">{scratchLabel(x)}</span>
            </div>
            {e - s >= 30 && <div className="text-[10px] text-muted">{fmtRange(toHM(s), toHM(e))}</div>}
            {others.length > 0 && e - s >= 45 && <div className="text-[10px] text-accent truncate">{others.join(', ')} viewing</div>}
            {canEdit && <span className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize" onPointerDown={(ev) => onBlockDown(ev, x, 'end')} aria-hidden />}
          </div>
        )
      })}
    </>
  )
}

function AddDraftDialog({ draft, onClose }: { draft: { date: string; start: number; end: number }; onClose: () => void }) {
  const { snap } = useTrip()
  const [q, setQ] = useState('')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [start, setStart] = useState(toHM(draft.start))
  const [end, setEnd] = useState(toHM(draft.end))
  const [busy, setBusy] = useState(false)
  if (!snap) return null
  const ideas = snap.activities.filter((a) => !a.archived && a.title.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8)

  async function add(activityId?: string) {
    setBusy(true)
    const ok = await createScratch({ activity_id: activityId ?? null, title: activityId ? '' : title.trim(), date: draft.date, start_time: start, end_time: end, notes })
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Add a draft — ${fmtDate(draft.date)}`}
      description="Pick an idea, or type anything as a note. You can move and resize it afterwards.">
      <div className="space-y-4">
        <div className="flex gap-2">
          <Field label="Start">{(id) => <Input id={id} type="time" step={900} value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
          <Field label="End">{(id) => <Input id={id} type="time" step={900} value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
        </div>
        <div>
          <Field label="From your ideas">{(id) => <Input id={id} placeholder="Search ideas" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />}</Field>
          <ul className="mt-2 max-h-56 overflow-y-auto divide-y divide-line rounded-md border border-line">
            {ideas.map((a) => (
              <li key={a.id}>
                <button className="w-full text-left px-3 py-1.5 text-sm hover:bg-raised disabled:opacity-50" disabled={busy} onClick={() => void add(a.id)}>{a.title}</button>
              </li>
            ))}
            {ideas.length === 0 && <li className="px-3 py-2 text-sm text-muted">No matching ideas.</li>}
          </ul>
        </div>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void add() }}>
          <Field label="…or a quick note">{(id) => <Input id={id} placeholder="e.g. Maybe ice skating?" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
          <Textarea aria-label="Notes" placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-[48px]" />
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!title.trim()} busy={busy}>Add note</Button>
          </div>
        </form>
      </div>
    </Dialog>
  )
}
