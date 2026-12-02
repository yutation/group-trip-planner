import { useDraggable } from '@dnd-kit/core'
import { CalendarPlus, ChevronDown, Clock, GripVertical, MessageSquare, Plus, Search, Star, ThumbsUp, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Activity, Evaluation } from '@/api/types'
import { EvalBadge, PriorityBadge, StatusBadge, TagChip } from '@/components/common'
import { ActivityFormDialog } from '@/components/dialogs/ActivityFormDialog'
import { ScheduleDialog } from '@/components/dialogs/ScheduleDialog'
import { Button, Checkbox, IconButton, Input, Select } from '@/components/ui'
import { useRecommendations, useSelectedSlotId } from '@/lib/hooks'
import { DIMENSION_LABEL, PRIORITY } from '@/lib/labels'
import { cn, fmtDuration, haversineKm, type Index } from '@/lib/utils'
import { useTrip } from '@/store/trip'

type Sort = 'score' | 'votes' | 'distance' | 'priority' | 'title'
const FILTER_DIMS = ['environment', 'distance', 'category', 'custom']

function likes(a: Activity) {
  return a.votes.filter((v) => v.vote === 'like').length - a.votes.filter((v) => v.vote === 'skip').length
}

function distanceFromBase(a: Activity, idx: Index, base: { lat: number | null; lon: number | null }) {
  const p = a.place_id ? idx.place.get(a.place_id) : null
  if (p?.lat == null || p?.lon == null || base.lat == null || base.lon == null) return Number.POSITIVE_INFINITY
  return haversineKm(base.lat, base.lon, p.lat, p.lon)
}

function hoursUncertain(a: Activity) {
  if (a.hours_policy === 'not_applicable') return false
  return a.hours.length === 0 || a.hours.some((h) => h.verification_status !== 'verified')
}

export function ActivityLibrary({ canEdit }: { canEdit: boolean }) {
  const { snap, idx, selection, select } = useTrip()
  const slotId = useSelectedSlotId()
  const recs = useRecommendations(slotId)
  const [q, setQ] = useState('')
  const [tagFilter, setTagFilter] = useState<Set<string>>(new Set())
  const [status, setStatus] = useState('active')
  const [priority, setPriority] = useState('')
  const [favorites, setFavorites] = useState(false)
  const [fitsWeather, setFitsWeather] = useState(false)
  const [openInSlot, setOpenInSlot] = useState(false)
  const [sort, setSort] = useState<Sort>('priority')
  const [showFilters, setShowFilters] = useState(false)
  const [creating, setCreating] = useState(false)
  const [scheduling, setScheduling] = useState<Activity | null>(null)

  const evalById = useMemo(() => new Map((recs.data?.results ?? []).map((e) => [e.activity_id, e])), [recs.data])
  const slot = slotId ? idx?.slot.get(slotId) : undefined
  const effectiveSort: Sort = sort === 'score' && !slotId ? 'priority' : sort

  const list = useMemo(() => {
    if (!snap || !idx) return []
    const me = snap.me.id
    const base = { lat: snap.trip.base_lat, lon: snap.trip.base_lon }
    const needle = q.trim().toLowerCase()
    const byDim = new Map<string, string[]>()
    for (const id of tagFilter) {
      const t = idx.tag.get(id)
      if (t) byDim.set(t.dimension, [...(byDim.get(t.dimension) ?? []), id])
    }
    const out = snap.activities.filter((a) => {
      if (status === 'active' && (a.archived || a.status === 'skipped')) return false
      if (status === 'archived' && !a.archived) return false
      if (status !== 'active' && status !== 'archived' && status !== 'all' && a.status !== status) return false
      if (priority && a.priority !== priority) return false
      if (favorites && !a.votes.some((v) => v.user_id === me && v.favorite)) return false
      // Tags: OR within a dimension, AND across dimensions.
      for (const ids of byDim.values()) if (!ids.some((id) => a.tag_ids.includes(id))) return false
      if (needle) {
        const place = a.place_id ? idx.place.get(a.place_id) : undefined
        const hay = [a.title, a.description, place?.name, place?.address, ...a.tag_ids.map((id) => idx.tag.get(id)?.label)].join(' ').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      const ev = evalById.get(a.id)
      if (slotId && fitsWeather && ev && (ev.components.weather ?? 0.5) < 0.6) return false
      if (slotId && openInSlot && ev && ev.reasons.some((r) => r.component === 'hours' && (r.severity === 'block' || r.severity === 'warn'))) return false
      return true
    })
    const cmp: Record<Sort, (a: Activity, b: Activity) => number> = {
      score: (a, b) => (evalById.get(b.id)?.score ?? -1) - (evalById.get(a.id)?.score ?? -1),
      votes: (a, b) => likes(b) - likes(a),
      distance: (a, b) => distanceFromBase(a, idx, base) - distanceFromBase(b, idx, base),
      priority: (a, b) => (PRIORITY[a.priority]?.rank ?? 9) - (PRIORITY[b.priority]?.rank ?? 9) || likes(b) - likes(a),
      title: (a, b) => a.title.localeCompare(b.title),
    }
    return out.sort((a, b) => cmp[effectiveSort](a, b) || a.title.localeCompare(b.title))
  }, [snap, idx, q, tagFilter, status, priority, favorites, fitsWeather, openInSlot, effectiveSort, evalById, slotId])

  if (!snap || !idx) return null
  const tagsByDim = FILTER_DIMS.map((d) => [d, snap.tags.filter((t) => t.dimension === d)] as const).filter(([, ts]) => ts.length)
  const toggleTag = (id: string) => {
    const n = new Set(tagFilter)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setTagFilter(n)
  }
  const activeFilters = tagFilter.size + (priority ? 1 : 0) + (favorites ? 1 : 0) + (fitsWeather ? 1 : 0) + (openInSlot ? 1 : 0) + (status !== 'active' ? 1 : 0)

  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="p-3 border-b border-line space-y-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Ideas</h2>
          <span className="text-xs text-muted">{list.length}</span>
          {canEdit && <Button size="sm" variant="primary" className="ml-auto" onClick={() => setCreating(true)}><Plus className="size-3.5" />Add</Button>}
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-faint" aria-hidden />
          <Input aria-label="Search activities" placeholder="Search activities, places, tags" className="pl-8 h-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted" htmlFor="lib-sort">Sort</label>
          <Select id="lib-sort" className="h-7 text-xs flex-1" value={effectiveSort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="score" disabled={!slotId}>{slotId ? `Best for ${slot?.name ?? 'slot'}` : 'Best fit (select a slot)'}</option>
            <option value="priority">Priority</option>
            <option value="votes">Votes</option>
            <option value="distance">Distance from base</option>
            <option value="title">Name</option>
          </Select>
          <Button size="sm" variant={activeFilters ? 'subtle' : 'ghost'} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
            Filters{activeFilters ? ` (${activeFilters})` : ''}<ChevronDown className={cn('size-3 transition', showFilters && 'rotate-180')} />
          </Button>
        </div>
        {showFilters && (
          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-2 gap-2">
              <Select aria-label="Status filter" className="h-7 text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="active">Active</option>
                <option value="candidate">Candidates</option>
                <option value="planned">Planned</option>
                <option value="locked">Locked</option>
                <option value="completed">Done</option>
                <option value="skipped">Skipped</option>
                <option value="archived">Archived</option>
                <option value="all">Everything</option>
              </Select>
              <Select aria-label="Priority filter" className="h-7 text-xs" value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">Any priority</option>
                <option value="must_do">Must do</option>
                <option value="preferred">Preferred</option>
                <option value="optional">Optional</option>
              </Select>
            </div>
            <Checkbox label="My favorites" checked={favorites} onChange={setFavorites} />
            <div className={cn('space-y-1', !slotId && 'opacity-50')}>
              <Checkbox label={`Open during ${slot ? slot.name.toLowerCase() : 'selected slot'}`} checked={openInSlot} disabled={!slotId} onChange={setOpenInSlot} />
              <Checkbox label="Fits the weather" checked={fitsWeather} disabled={!slotId} onChange={setFitsWeather} />
              {!slotId && <p className="text-xs text-faint">Select a time slot on the board to use these.</p>}
            </div>
            {tagsByDim.map(([dim, ts]) => (
              <div key={dim}>
                <p className="text-[11px] uppercase tracking-wide text-faint mb-1">{DIMENSION_LABEL[dim] ?? dim}</p>
                <div className="flex flex-wrap gap-1">
                  {ts.map((t) => <TagChip key={t.id} tag={t} active={tagFilter.has(t.id)} onClick={() => toggleTag(t.id)} />)}
                </div>
              </div>
            ))}
            {activeFilters > 0 && (
              <button className="text-xs text-accent hover:underline" onClick={() => {
                setTagFilter(new Set()); setPriority(''); setFavorites(false); setFitsWeather(false); setOpenInSlot(false); setStatus('active')
              }}>Clear filters</button>
            )}
          </div>
        )}
      </div>
      <ul className="flex-1 overflow-y-auto p-2 space-y-1.5" aria-label="Activities">
        {list.length === 0 && <li className="text-sm text-muted text-center py-8">No activities match.</li>}
        {list.map((a) => (
          <ActivityCard key={a.id} activity={a} idx={idx} meId={snap.me.id} canEdit={canEdit}
            selected={selection?.kind === 'activity' && selection.id === a.id} ev={slotId ? evalById.get(a.id) : undefined}
            onSelect={() => select({ kind: 'activity', id: a.id })} onSchedule={() => setScheduling(a)} />
        ))}
      </ul>
      {creating && <ActivityFormDialog onClose={() => setCreating(false)} />}
      {scheduling && <ScheduleDialog activity={scheduling} onClose={() => setScheduling(null)} />}
    </div>
  )
}

function ActivityCard({ activity: a, idx, meId, selected, ev, canEdit, onSelect, onSchedule }: {
  activity: Activity
  idx: Index
  meId: string
  selected: boolean
  ev?: Evaluation
  canEdit: boolean
  onSelect: () => void
  onSchedule: () => void
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `activity:${a.id}`, disabled: !canEdit || a.archived })
  const place = a.place_id ? idx.place.get(a.place_id) : undefined
  const dist = a.tag_ids.map((id) => idx.tag.get(id)).filter((t) => t?.dimension === 'distance')
  const like = a.votes.filter((v) => v.vote === 'like').length
  const fav = a.votes.some((v) => v.user_id === meId && v.favorite)
  return (
    <li ref={setNodeRef}
      className={cn('group rounded-lg border bg-surface px-2 py-2 transition', selected ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line-strong',
        isDragging && 'opacity-40', a.archived && 'opacity-60')}>
      <div className="flex items-start gap-1">
        {canEdit && !a.archived && (
          <button {...listeners} {...attributes} aria-label={`Drag ${a.title} onto a time slot`}
            className="mt-0.5 cursor-grab text-faint hover:text-ink touch-none rounded">
            <GripVertical className="size-4" />
          </button>
        )}
        <button className="flex-1 min-w-0 text-left" onClick={onSelect}>
          <div className="flex items-center gap-1">
            <span className="text-sm font-medium truncate">{a.title}</span>
            {fav && <Star className="size-3 shrink-0 fill-amber-400 text-amber-400" aria-label="Favorite" />}
          </div>
          {place && <div className="text-xs text-muted truncate">{place.name}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {a.priority !== 'optional' && <PriorityBadge priority={a.priority} />}
            {a.status !== 'candidate' && <StatusBadge status={a.status} />}
            {dist.map((t) => t && <TagChip key={t.id} tag={t} />)}
            <span className="inline-flex items-center gap-0.5 text-[11px] text-muted"><Clock className="size-3" />{fmtDuration(a.duration_min_minutes, a.duration_max_minutes)}</span>
            {hoursUncertain(a) && <span className="inline-flex items-center gap-0.5 text-[11px] text-warn" title="Opening hours unknown or unverified"><TriangleAlert className="size-3" />hours</span>}
            {like > 0 && <span className="inline-flex items-center gap-0.5 text-[11px] text-muted"><ThumbsUp className="size-3" />{like}</span>}
            {a.comment_count > 0 && <span className="inline-flex items-center gap-0.5 text-[11px] text-muted"><MessageSquare className="size-3" />{a.comment_count}</span>}
          </div>
          {ev && <div className="mt-1"><EvalBadge status={ev.status} score={ev.score} /></div>}
        </button>
        {canEdit && !a.archived && (
          <IconButton size="sm" label={`Schedule ${a.title}`} onClick={onSchedule} className="opacity-70 group-hover:opacity-100">
            <CalendarPlus className="size-4" />
          </IconButton>
        )}
      </div>
    </li>
  )
}
