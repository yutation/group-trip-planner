import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { CalendarDays, History, LayoutGrid, Lightbulb, List, Map as MapIcon, NotebookPen, Scale, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ItineraryBoard } from '@/components/board/ItineraryBoard'
import { DetailPanel } from '@/components/detail/DetailPanel'
import { ConflictDialog, OverrideDialog } from '@/components/dialogs/ConflictDialogs'
import { ActivityLibrary } from '@/components/library/ActivityLibrary'
import { Button, Empty, Spinner, Tabs } from '@/components/ui'
import { DayView } from '@/components/views/DayView'
import { HistoryView } from '@/components/views/HistoryView'
import { MapView } from '@/components/views/MapView'
import { MobileItinerary } from '@/components/views/MobileItinerary'
import { RulesView } from '@/components/views/RulesView'
import { ScratchpadView, minuteAtY, toHM } from '@/components/views/ScratchpadView'
import { createScratch } from '@/lib/scratchActions'
import { WorkspaceHeader } from '@/components/WorkspaceHeader'
import { moveItem, scheduleActivity } from '@/lib/actions'
import { cn } from '@/lib/utils'
import { useTrip } from '@/store/trip'

function useMediaQuery(q: string) {
  const [match, setMatch] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const fn = () => setMatch(m.matches)
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }, [q])
  return match
}

type CenterTab = 'board' | 'scratch' | 'day' | 'map' | 'rules' | 'history'
type MobileTab = 'plan' | 'ideas' | 'map' | 'more'

export default function TripWorkspace() {
  const { tripId = '' } = useParams()
  const { open, close, snap, idx, loadState, loadError, accessLost, selection, select } = useTrip()
  const desktop = useMediaQuery('(min-width: 1024px)')
  const [tab, setTab] = useState<CenterTab>('board')
  const [mobileTab, setMobileTab] = useState<MobileTab>('plan')
  const [dragLabel, setDragLabel] = useState<string | null>(null)
  const [dayFocus, setDayFocus] = useState<string | null>(null)
  const dropArea = useRef<HTMLElement | null>(null)
  const lastPointer = useRef<{ x: number; y: number } | null>(null)

  // Only drop where the pointer is, and only inside the visible itinerary pane: slots scrolled out of
  // view (e.g. hidden behind the side panels) must never catch a drop.
  const collision = useCallback<CollisionDetection>((args) => {
    const pane = dropArea.current?.getBoundingClientRect()
    const p = args.pointerCoordinates
    if (!pane || !p || p.x < pane.left || p.x > pane.right || p.y < pane.top || p.y > pane.bottom) return []
    lastPointer.current = p
    return pointerWithin(args)
  }, [])

  useEffect(() => {
    open(tripId)
    return () => close()
  }, [tripId, open, close])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  )

  if (loadState === 'error' || accessLost) {
    return (
      <div className="h-full grid place-items-center px-4">
        <Empty title={accessLost ? 'Disconnected from this trip' : "Couldn't open this trip"}>
          <p className="mb-3">{loadError}</p>
          <Link to="/" className="text-accent underline">Back to trips</Link>
        </Empty>
      </div>
    )
  }
  if (!snap || !idx) {
    return <div className="h-full grid place-items-center"><Spinner className="size-6" /></div>
  }

  const canEdit = snap.role !== 'viewer'

  function onDragStart(e: DragStartEvent) {
    const [kind, id] = String(e.active.id).split(':')
    const title = kind === 'activity' ? idx!.activity.get(id)?.title : idx!.activity.get(snap!.items.find((i) => i.id === id)?.activity_id ?? '')?.title
    setDragLabel(title ?? null)
  }

  function onDragEnd(e: DragEndEvent) {
    setDragLabel(null)
    if (!e.over || !canEdit) return
    const [kind, id] = String(e.active.id).split(':')
    const [overKind, slotId] = String(e.over.id).split(':')
    if (overKind === 'scratchday' && kind === 'activity') {
      // Drop an idea onto a time in the scratchpad: the pointer's final y gives the start time.
      // (dnd-kit's delta includes scroll adjustments, so use the pointer position seen by collision detection.)
      const col = document.querySelector(`[data-date="${slotId}"]`)?.getBoundingClientRect()
      if (!col || !lastPointer.current) return
      const start = minuteAtY(lastPointer.current.y, col.top)
      const a = idx!.activity.get(id)
      const dur = a?.duration_min_minutes != null || a?.duration_max_minutes != null
        ? Math.round(((a.duration_min_minutes ?? a.duration_max_minutes!) + (a.duration_max_minutes ?? a.duration_min_minutes!)) / 2 / 15) * 15
        : 60
      void createScratch({ activity_id: id, date: slotId, start_time: toHM(start), end_time: toHM(Math.min(24 * 60 - 15, start + Math.max(15, dur))) })
      return
    }
    if (overKind !== 'slot') return
    if (kind === 'activity') void scheduleActivity(id, { slot_id: slotId })
    if (kind === 'item') {
      const item = snap!.items.find((i) => i.id === id)
      if (!item || item.slot_id === slotId) return
      void moveItem(item, { slot_id: slotId })
    }
  }

  const center = (
    <>
      {tab === 'board' && <ItineraryBoard canEdit={canEdit} onOpenDay={(d) => { setDayFocus(d); setTab('day') }} />}
      {tab === 'scratch' && <ScratchpadView canEdit={canEdit} />}
      {tab === 'day' && <DayView initialDate={dayFocus} />}
      {tab === 'map' && <MapView />}
      {tab === 'rules' && <RulesView canEdit={canEdit} />}
      {tab === 'history' && <HistoryView canEdit={canEdit} />}
    </>
  )

  if (!desktop) {
    return (
      <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragEnd={onDragEnd}>
        <div className="h-full flex flex-col">
          <WorkspaceHeader compact />
          <main ref={dropArea} className="flex-1 min-h-0 overflow-y-auto">
            {mobileTab === 'plan' && <MobileItinerary />}
            {mobileTab === 'ideas' && <ActivityLibrary canEdit={canEdit} />}
            {mobileTab === 'map' && <MapView />}
            {mobileTab === 'more' && (
              <div className="flex flex-col">
                <RulesView canEdit={canEdit} />
                <div className="border-t border-line"><HistoryView canEdit={canEdit} /></div>
              </div>
            )}
          </main>
          <nav className="no-print grid grid-cols-4 border-t border-line bg-surface" aria-label="Sections">
            {([['plan', 'Itinerary', List], ['ideas', 'Ideas', Lightbulb], ['map', 'Map', MapIcon], ['more', 'Rules & history', Scale]] as const).map(([v, label, Icon]) => (
              <button key={v} onClick={() => setMobileTab(v)} aria-current={mobileTab === v ? 'page' : undefined}
                className={cn('flex flex-col items-center gap-0.5 py-2 text-[11px]', mobileTab === v ? 'text-accent' : 'text-muted')}>
                <Icon className="size-5" />{label}
              </button>
            ))}
          </nav>
          {selection && (
            <div className="fixed inset-0 z-30 bg-surface flex flex-col" role="dialog" aria-modal="true" aria-label="Details">
              <div className="flex items-center justify-between px-3 h-12 border-b border-line">
                <span className="text-sm font-medium">Details</span>
                <Button size="sm" variant="ghost" onClick={() => select(null)}><X className="size-4" />Close</Button>
              </div>
              <div className="flex-1 overflow-y-auto"><DetailPanel canEdit={canEdit} /></div>
            </div>
          )}
          <ConflictDialog />
          <OverrideDialog />
        </div>
      </DndContext>
    )
  }

  return (
    <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="h-full flex flex-col">
        <WorkspaceHeader />
        <div className="flex-1 min-h-0 grid grid-cols-[minmax(280px,320px)_minmax(0,1fr)_minmax(320px,380px)]">
          <aside className="min-h-0 border-r border-line bg-surface flex flex-col" aria-label="Activity library">
            <ActivityLibrary canEdit={canEdit} />
          </aside>
          <section className="min-h-0 flex flex-col" aria-label="Itinerary">
            <Tabs value={tab} onValueChange={(v) => setTab(v as CenterTab)} tabs={[
              { value: 'board', label: <span className="inline-flex items-center gap-1.5"><LayoutGrid className="size-3.5" />Board</span> },
              { value: 'scratch', label: <span className="inline-flex items-center gap-1.5"><NotebookPen className="size-3.5" />Scratchpad</span> },
              { value: 'day', label: <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-3.5" />Day</span> },
              { value: 'map', label: <span className="inline-flex items-center gap-1.5"><MapIcon className="size-3.5" />Map</span> },
              { value: 'rules', label: <span className="inline-flex items-center gap-1.5"><Scale className="size-3.5" />Rules</span> },
              { value: 'history', label: <span className="inline-flex items-center gap-1.5"><History className="size-3.5" />History</span> },
            ]} />
            <div ref={(el) => { dropArea.current = el }} className="flex-1 min-h-0 overflow-auto">{center}</div>
          </section>
          <aside className="min-h-0 border-l border-line bg-surface overflow-y-auto" aria-label="Details">
            <DetailPanel canEdit={canEdit} />
          </aside>
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragLabel && <div className="rounded-md border border-accent bg-surface px-3 py-2 text-sm font-medium shadow-xl">{dragLabel}</div>}
      </DragOverlay>
      <ConflictDialog />
      <OverrideDialog />
    </DndContext>
  )
}
