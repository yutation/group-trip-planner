import {
  Archive, ArchiveRestore, CalendarPlus, Car, Clock, Copy, DollarSign, ExternalLink, Lock, MapPin, Minus, Pencil, Plus, RefreshCw, Star, ThumbsDown, ThumbsUp, Trash2, Unlock,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import * as api from '@/api/endpoints'
import type { Activity, Item, Slot, WeatherCondition } from '@/api/types'
import { RuleChip } from '@/components/board/ItineraryBoard'
import { Avatar, EvalBadge, PriorityBadge, ReasonList, ScoreBar, StatusBadge, TagChip, VerificationBadge, WeatherChip, WeatherIcon } from '@/components/common'
import { ActivityFormDialog } from '@/components/dialogs/ActivityFormDialog'
import { HoursDialog } from '@/components/dialogs/HoursDialog'
import { ScheduleDialog } from '@/components/dialogs/ScheduleDialog'
import { Badge, Button, Checkbox, Empty, Field, IconButton, Input, Segmented, Select, Spinner, Textarea } from '@/components/ui'
import { errorMessage, removeItem, run, scheduleActivity, updateItem } from '@/lib/actions'
import { rulesFor } from '@/lib/constraints'
import { useRecommendations, useSlotFit } from '@/lib/hooks'
import { WEATHER, WEATHER_OPTIONS } from '@/lib/labels'
import { addMinutes, cn, fmtDate, fmtDuration, fmtRange, hhmm, mapsUrl, relTime } from '@/lib/utils'
import { useTrip } from '@/store/trip'
import { Comments } from './Comments'
import { ScratchPanel } from './ScratchPanel'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function DetailPanel({ canEdit }: { canEdit: boolean }) {
  const { selection, snap, idx } = useTrip()
  if (!snap || !idx) return null
  if (!selection) return <Overview canEdit={canEdit} />
  if (selection.kind === 'slot') {
    const slot = idx.slot.get(selection.id)
    return slot ? <SlotPanel slot={slot} canEdit={canEdit} /> : <Overview canEdit={canEdit} />
  }
  if (selection.kind === 'scratch') {
    const draft = snap.scratch?.find((x) => x.id === selection.id)
    return draft ? <ScratchPanel draft={draft} canEdit={canEdit} /> : <Overview canEdit={canEdit} />
  }
  if (selection.kind === 'item') {
    const item = snap.items.find((i) => i.id === selection.id)
    const a = item && idx.activity.get(item.activity_id)
    return item && a ? <ItemPanel item={item} activity={a} canEdit={canEdit} /> : <Overview canEdit={canEdit} />
  }
  const a = idx.activity.get(selection.id)
  return a ? <ActivityPanel activity={a} canEdit={canEdit} /> : <Overview canEdit={canEdit} />
}

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="px-4 py-3 border-b border-line">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function Viewers({ target }: { target: string }) {
  const { presence, snap } = useTrip()
  const others = presence.filter((p) => p.user_id !== snap?.me.id && p.viewing === target)
  if (!others.length) return null
  return (
    <div className="flex items-center gap-1.5 text-xs text-accent" role="status">
      {others.map((p) => <Avatar key={p.user_id} id={p.user_id} name={p.display_name} size="sm" />)}
      <span>{others.map((p) => p.display_name).join(', ')} also viewing</span>
    </div>
  )
}

// ---------- overview ----------

function Overview({ canEdit }: { canEdit: boolean }) {
  const { snap, idx, weather, evaluations, select } = useTrip()
  const [refreshing, setRefreshing] = useState(false)
  if (!snap || !idx) return null
  const scheduled = new Set(snap.items.map((i) => i.activity_id))
  const mustDos = snap.activities.filter((a) => a.priority === 'must_do' && !a.archived && !scheduled.has(a.id))
  const flagged = snap.items.filter((i) => evaluations[i.id] && evaluations[i.id].status !== 'eligible')
  const settings = snap.trip.settings as { arrival?: { time_unknown?: boolean; note?: string }; departure?: { time_unknown?: boolean; note?: string }; car_available?: boolean | null }

  async function refresh() {
    setRefreshing(true)
    try {
      const r = await api.weather.refresh(snap!.trip.id, true)
      if (r.errors.length) toast.warning('Weather partly unavailable', { description: r.errors.join(' ') })
      else toast.success(r.fetched ? `Forecast updated (${r.fetched} location${r.fetched > 1 ? 's' : ''})` : 'Forecast is already fresh')
      await useTrip.getState().reloadWeather()
      await useTrip.getState().reloadEvaluations()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div>
      <Section title="Trip">
        {snap.trip.description && <p className="text-sm mb-2">{snap.trip.description}</p>}
        <ul className="text-sm space-y-1 text-muted">
          <li>Arrival: {settings.arrival?.time_unknown ? 'time not set' : 'set'}{settings.arrival?.note ? ` — ${settings.arrival.note}` : ''}</li>
          <li>Departure: {settings.departure?.time_unknown ? 'time not set' : 'set'}{settings.departure?.note ? ` — ${settings.departure.note}` : ''}</li>
          <li className="flex items-center gap-1"><Car className="size-3.5" />Car: {settings.car_available == null ? 'not confirmed' : settings.car_available ? 'available' : 'none'}</li>
        </ul>
        <p className="text-xs text-faint mt-2">Select a time slot to see ranked suggestions, or an activity for details.</p>
      </Section>
      <Section title="Weather" action={canEdit && <Button size="sm" variant="ghost" busy={refreshing} onClick={() => void refresh()}><RefreshCw className="size-3.5" />Refresh</Button>}>
        {!weather?.provider ? <p className="text-sm text-muted">Weather is turned off for this trip.</p> : (
          <>
            <p className="text-xs text-muted mb-2">
              {weather.provider.label} · {weather.fetched_at ? `updated ${relTime(weather.fetched_at)}` : 'not fetched yet'}
              {weather.last_error && <span className="text-warn"> · last refresh failed: {weather.last_error}</span>}
            </p>
            <ul className="space-y-1">
              {idx.dates.map((d) => {
                const ws = snap.slots.filter((s) => s.date === d).map((s) => ({ s, w: weather.slots.find((x) => x.slot_id === s.id) }))
                return (
                  <li key={d} className="flex items-center gap-2 text-sm">
                    <span className="w-24 shrink-0 text-muted whitespace-nowrap">{fmtDate(d)}</span>
                    <span className="flex flex-wrap gap-1">{ws.map(({ s, w }) => <WeatherChip key={s.id} w={w} compact />)}</span>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </Section>
      {flagged.length > 0 && (
        <Section title="Needs attention">
          <ul className="space-y-2">
            {flagged.map((i) => (
              <li key={i.id}>
                <button className="text-left w-full" onClick={() => select({ kind: 'item', id: i.id })}>
                  <div className="flex items-center gap-2 text-sm font-medium">{idx.activity.get(i.activity_id)?.title}<EvalBadge status={evaluations[i.id].status} /></div>
                  <ReasonList reasons={evaluations[i.id].reasons} max={2} compact />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {mustDos.length > 0 && (
        <Section title="Must-dos not scheduled">
          <ul className="space-y-1">
            {mustDos.map((a) => <li key={a.id}><button className="text-sm text-accent hover:underline" onClick={() => select({ kind: 'activity', id: a.id })}>{a.title}</button></li>)}
          </ul>
        </Section>
      )}
    </div>
  )
}

// ---------- slot: weather + recommendations ----------

function SlotPanel({ slot, canEdit }: { slot: Slot; canEdit: boolean }) {
  const { snap, idx, weather, select } = useTrip()
  const recs = useRecommendations(slot.id)
  const [hideBlocked, setHideBlocked] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  if (!snap || !idx) return null
  const w = weather?.slots.find((x) => x.slot_id === slot.id)
  const rules = [...rulesFor(snap.constraints, { date: slot.date, slotId: slot.id, includeTrip: true })]
  const results = (recs.data?.results ?? []).filter((r) => !hideBlocked || r.status !== 'blocked')

  async function setWeather(condition: WeatherCondition | null) {
    await run(() => api.slots.setWeather(snap!.trip.id, slot.id, { expected_revision: slot.revision, condition,
      note: condition ? 'Set manually by the group' : '' }), condition ? `Planning weather set to ${WEATHER[condition].label}` : 'Using the forecast again')
    void useTrip.getState().reloadSnapshot()
    void useTrip.getState().reloadWeather()
  }

  return (
    <div>
      <div className="px-4 pt-4 pb-3 border-b border-line">
        <p className="text-xs text-muted">{fmtDate(slot.date, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <h2 className="text-lg font-semibold">{slot.name} <span className="text-sm font-normal text-muted">{fmtRange(slot.start_time, slot.end_time)}</span></h2>
        {rules.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{rules.map((c) => <RuleChip key={c.id} c={c} />)}</div>}
        {slot.notes && <p className="text-sm text-muted mt-2">{slot.notes}</p>}
        <Viewers target={`slot:${slot.id}`} />
      </div>
      <Section title="Weather for planning">
        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2">
            <WeatherIcon condition={w?.effective ?? 'unknown'} className="size-5" />
            <span className="font-medium">{WEATHER[w?.effective ?? 'unknown'].label}</span>
            <span className="text-muted">({w?.effective_source === 'override' ? 'set by the group' : w?.effective_source === 'forecast' ? 'from forecast' : 'no data'})</span>
          </div>
          <div className="text-muted">
            Forecast: {w?.forecast ? (
              <>
                {WEATHER[w.forecast.condition]?.label}
                {w.forecast.precip_prob_max != null && `, ${Math.round(w.forecast.precip_prob_max)}% chance of rain`}
                {w.forecast.temp_min != null && `, ${Math.round(w.forecast.temp_min)}–${Math.round(w.forecast.temp_max ?? w.forecast.temp_min)}°C`}
                <span className="block text-xs text-faint">{w.forecast.source} · updated {relTime(w.forecast.fetched_at)}{w.forecast.stale ? ' · stale' : ''}</span>
              </>
            ) : 'not available'}
          </div>
          {canEdit && (
            <div className="flex items-center gap-2">
              <label htmlFor="wx-override" className="text-xs text-muted">Plan as</label>
              <Select id="wx-override" className="h-8 text-sm w-40" value={slot.weather_override ?? ''}
                onChange={(e) => void setWeather((e.target.value || null) as WeatherCondition | null)}>
                <option value="">Use forecast</option>
                {WEATHER_OPTIONS.map((c) => <option key={c} value={c}>{WEATHER[c].label}</option>)}
              </Select>
            </div>
          )}
          <p className="text-xs text-faint">Setting the planning weather never changes the forecast, and refreshing the forecast never undoes it.</p>
        </div>
      </Section>
      <Section title="Suggestions" action={<Checkbox label={<span className="text-xs">Hide blocked</span>} checked={hideBlocked} onChange={setHideBlocked} />}>
        {recs.loading && !recs.data ? <Spinner /> : recs.error ? <p className="text-sm text-danger">{recs.error}</p> : (
          <>
            {recs.data && (
              <p className="text-[11px] text-faint mb-2">
                Ranked by {Object.entries(recs.data.weights).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')}.
              </p>
            )}
            <ol className="space-y-2">
              {results.map((r) => {
                const a = idx.activity.get(r.activity_id)
                if (!a) return null
                const open = expanded === r.activity_id
                const top = r.reasons.filter((x) => x.severity === 'block' || x.severity === 'warn')
                return (
                  <li key={r.activity_id} className={cn('rounded-lg border p-2', r.status === 'blocked' ? 'border-line bg-raised' : 'border-line')}>
                    <div className="flex items-start gap-2">
                      <button className="flex-1 min-w-0 text-left" onClick={() => setExpanded(open ? null : r.activity_id)} aria-expanded={open}>
                        <div className="text-sm font-medium truncate">{a.title}</div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <EvalBadge status={r.status} />
                          <ScoreBar value={r.score} />
                          <span className="text-[11px] text-muted tabular-nums">{Math.round(r.score)}</span>
                          {r.local_start && <span className="text-[11px] text-muted">{fmtRange(r.local_start, r.local_end)}</span>}
                        </div>
                      </button>
                      {canEdit && (
                        <Button size="sm" variant={r.status === 'blocked' ? 'secondary' : 'primary'} busy={adding === r.activity_id}
                          onClick={async () => {
                            setAdding(r.activity_id)
                            await scheduleActivity(r.activity_id, { slot_id: slot.id })
                            setAdding(null)
                          }}>
                          {r.status === 'blocked' ? 'Override…' : 'Add'}
                        </Button>
                      )}
                    </div>
                    <div className="mt-1.5">
                      {open ? (
                        <div className="space-y-2">
                          <ReasonList reasons={r.reasons} max={20} compact />
                          <dl className="grid grid-cols-5 gap-1 text-[10px] text-muted">
                            {Object.entries(r.components).map(([k, v]) => (
                              <div key={k} className="text-center"><dt>{k}</dt><dd className="tabular-nums font-medium text-ink">{Math.round(v * 100)}</dd></div>
                            ))}
                          </dl>
                          <button className="text-xs text-accent hover:underline" onClick={() => select({ kind: 'activity', id: a.id })}>Open activity</button>
                        </div>
                      ) : top.length > 0 ? <ReasonList reasons={top} max={2} compact /> : (
                        <ReasonList reasons={r.reasons.filter((x) => x.severity === 'good').slice(0, 2)} max={2} compact />
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          </>
        )}
      </Section>
    </div>
  )
}

// ---------- item ----------

function ItemPanel({ item, activity, canEdit }: { item: Item; activity: Activity; canEdit: boolean }) {
  const { evaluations, idx } = useTrip()
  const ev = evaluations[item.id]
  const [f, setF] = useState({ date: item.local_date, start: hhmm(item.local_start), end: hhmm(item.local_end), notes: item.notes })
  const [moving, setMoving] = useState(false)
  useEffect(() => {
    setF({ date: item.local_date, start: hhmm(item.local_start), end: hhmm(item.local_end), notes: item.notes })
  }, [item.revision, item.local_date, item.local_start, item.local_end, item.notes])
  if (!idx) return null
  const slot = item.slot_id ? idx.slot.get(item.slot_id) : undefined
  const changedTime = f.date !== item.local_date || f.start !== hhmm(item.local_start) || f.end !== hhmm(item.local_end)

  const nudge = (which: 'start' | 'end' | 'both', delta: number) => {
    const n = { ...f }
    if (which !== 'end') n.start = addMinutes(f.start, delta)
    if (which !== 'start') n.end = addMinutes(f.end, delta)
    setF(n)
  }

  return (
    <div>
      <div className="px-4 pt-4 pb-3 border-b border-line">
        <p className="text-xs text-muted">{fmtDate(item.local_date, { weekday: 'long', month: 'long', day: 'numeric' })}{slot ? ` · ${slot.name}` : ''}</p>
        <h2 className="text-lg font-semibold leading-snug">{activity.title}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <StatusBadge status={item.locked ? 'locked' : item.status === 'planned' ? 'planned' : item.status} />
          {ev && <EvalBadge status={ev.status} />}
          {item.time_flexible && <Badge className="bg-info-soft text-muted">Placeholder time</Badge>}
          {item.updated_by && <span className="text-[11px] text-faint">edited by {idx.memberName.get(item.updated_by) ?? 'someone'} {relTime(item.updated_at)}</span>}
        </div>
        <Viewers target={`item:${item.id}`} />
      </div>
      {ev && ev.reasons.length > 0 && (
        <Section title="Checks">
          <ReasonList reasons={ev.reasons} max={6} />
          {item.override_reason && <p className="text-sm mt-2"><span className="font-medium text-danger">Override:</span> {item.override_reason}</p>}
        </Section>
      )}
      <Section title="When">
        <div className="grid grid-cols-3 gap-2">
          <Field label="Day">{(id) => (
            <Select id={id} disabled={!canEdit || item.locked} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })}>
              {idx.dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
            </Select>
          )}</Field>
          <Field label="Start">{(id) => <Input id={id} type="time" disabled={!canEdit || item.locked} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />}</Field>
          <Field label="End">{(id) => <Input id={id} type="time" disabled={!canEdit || item.locked} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />}</Field>
        </div>
        {canEdit && !item.locked && (
          <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
            <span className="text-muted mr-1">Shift</span>
            <IconButton size="sm" label="15 minutes earlier" onClick={() => nudge('both', -15)}><Minus className="size-3.5" /></IconButton>
            <IconButton size="sm" label="15 minutes later" onClick={() => nudge('both', 15)}><Plus className="size-3.5" /></IconButton>
            <span className="text-muted mx-1">Length</span>
            <IconButton size="sm" label="15 minutes shorter" onClick={() => nudge('end', -15)}><Minus className="size-3.5" /></IconButton>
            <IconButton size="sm" label="15 minutes longer" onClick={() => nudge('end', 15)}><Plus className="size-3.5" /></IconButton>
            {changedTime && (
              <Button size="sm" variant="primary" className="ml-auto"
                onClick={() => void updateItem(item, { local_date: f.date, start_time: f.start, end_time: f.end, ...(f.date !== item.local_date ? { slot_id: null } : {}) }, 'Time updated')}>
                Save time
              </Button>
            )}
          </div>
        )}
        {item.locked && <p className="text-xs text-muted mt-2">Unlock to change the time.</p>}
      </Section>
      <Section title="Notes">
        <Textarea aria-label="Notes" disabled={!canEdit} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        {canEdit && f.notes !== item.notes && (
          <div className="mt-2 flex justify-end"><Button size="sm" variant="primary" onClick={() => void updateItem(item, { notes: f.notes }, 'Notes saved')}>Save notes</Button></div>
        )}
      </Section>
      {canEdit && (
        <Section title="Actions">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void updateItem(item, { locked: !item.locked }, item.locked ? 'Unlocked' : 'Locked')}>
              {item.locked ? <Unlock className="size-3.5" /> : <Lock className="size-3.5" />}{item.locked ? 'Unlock' : 'Lock'}
            </Button>
            <Button size="sm" disabled={item.locked} onClick={() => setMoving(true)}>Move to…</Button>
            <Button size="sm" onClick={() => void run(() => api.itinerary.duplicate(useTrip.getState().tripId!, item.id).then((r) => r.item && useTrip.getState().replaceItem(r.item)), 'Duplicated')}>
              <Copy className="size-3.5" />Duplicate
            </Button>
            <Segmented label="Status" value={item.status as 'planned' | 'completed' | 'skipped'}
              onChange={(v) => void updateItem(item, { status: v })}
              options={[{ value: 'planned', label: 'Planned' }, { value: 'completed', label: 'Done' }, { value: 'skipped', label: 'Skipped' }]} />
            <Checkbox label="Placeholder time" checked={item.time_flexible} onChange={(v) => void updateItem(item, { time_flexible: v })} />
            <Button size="sm" variant="ghost" className="text-danger" disabled={item.locked} onClick={() => { void removeItem(item); useTrip.getState().select(null) }}>
              <Trash2 className="size-3.5" />Remove
            </Button>
          </div>
        </Section>
      )}
      <Section title="Comments on this plan">
        <Comments target={{ itinerary_item_id: item.id }} canComment />
      </Section>
      <ActivityBody activity={activity} canEdit={canEdit} />
      {moving && <ScheduleDialog activity={activity} item={item} onClose={() => setMoving(false)} />}
    </div>
  )
}

// ---------- activity ----------

function ActivityPanel({ activity, canEdit }: { activity: Activity; canEdit: boolean }) {
  const { idx, snap } = useTrip()
  const [scheduling, setScheduling] = useState(false)
  if (!idx || !snap) return null
  const items = idx.itemsByActivity.get(activity.id) ?? []
  return (
    <div>
      <div className="px-4 pt-4 pb-3 border-b border-line">
        <h2 className="text-lg font-semibold leading-snug">{activity.title}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <StatusBadge status={activity.status} />
          <PriorityBadge priority={activity.priority} />
          {activity.archived && <Badge className="bg-info-soft text-muted">Archived</Badge>}
        </div>
        {items.length > 0 && (
          <ul className="mt-2 text-sm">
            {items.map((i) => (
              <li key={i.id}>
                <button className="text-accent hover:underline" onClick={() => useTrip.getState().select({ kind: 'item', id: i.id })}>
                  Scheduled {fmtDate(i.local_date)} {fmtRange(i.local_start, i.local_end)}
                </button>
              </li>
            ))}
          </ul>
        )}
        {canEdit && !activity.archived && (
          <Button size="sm" variant="primary" className="mt-3" onClick={() => setScheduling(true)}><CalendarPlus className="size-3.5" />{items.length ? 'Schedule again' : 'Schedule'}</Button>
        )}
        <Viewers target={`activity:${activity.id}`} />
      </div>
      <ActivityBody activity={activity} canEdit={canEdit} showFit />
      {scheduling && <ScheduleDialog activity={activity} onClose={() => setScheduling(false)} />}
    </div>
  )
}

function ActivityBody({ activity: a, canEdit, showFit }: { activity: Activity; canEdit: boolean; showFit?: boolean }) {
  const { snap, idx } = useTrip()
  const [editing, setEditing] = useState(false)
  const [hours, setHours] = useState(false)
  if (!snap || !idx) return null
  const place = a.place_id ? idx.place.get(a.place_id) : undefined
  const me = snap.me.id
  const mine = a.votes.find((v) => v.user_id === me)
  const tags = a.tag_ids.map((id) => idx.tag.get(id)).filter(Boolean)
  const exceptions = a.hours.filter((h) => h.kind === 'exception')
  const weekly = a.hours.filter((h) => h.kind === 'weekly')

  async function vote(v: 'like' | 'neutral' | 'skip') {
    await run(() => api.activities.vote(snap!.trip.id, a.id, { vote: mine?.vote === v ? 'neutral' : v }))
    void useTrip.getState().reloadSnapshot()
  }
  async function favorite() {
    await run(() => api.activities.vote(snap!.trip.id, a.id, { favorite: !mine?.favorite }))
    void useTrip.getState().reloadSnapshot()
  }
  async function archive() {
    await run(() => api.activities.update(snap!.trip.id, a.id, { expected_revision: a.revision, archived: !a.archived }), a.archived ? 'Restored' : 'Archived')
    void useTrip.getState().reloadSnapshot()
  }

  return (
    <>
      <Section title="Details" action={canEdit && (
        <div className="flex gap-1">
          <IconButton size="sm" label="Edit activity" onClick={() => setEditing(true)}><Pencil className="size-3.5" /></IconButton>
          <IconButton size="sm" label={a.archived ? 'Restore activity' : 'Archive activity'} onClick={() => void archive()}>
            {a.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
          </IconButton>
        </div>
      )}>
        {a.description && <p className="text-sm mb-2">{a.description}</p>}
        <div className="flex flex-wrap gap-1 mb-2">{tags.map((t) => t && <TagChip key={t.id} tag={t} />)}</div>
        <ul className="text-sm space-y-1">
          <li className="flex items-center gap-1.5"><Clock className="size-3.5 text-muted" />{fmtDuration(a.duration_min_minutes, a.duration_max_minutes)} <span className="text-xs text-faint">(estimate)</span></li>
          {a.cost_estimate != null && <li className="flex items-center gap-1.5"><DollarSign className="size-3.5 text-muted" />{a.cost_estimate} {a.cost_currency} <span className="text-xs text-faint">(estimate)</span></li>}
          {a.requirements.includes('car_or_transit_plan') && <li className="flex items-center gap-1.5"><Car className="size-3.5 text-muted" />Needs a car or transit plan</li>}
          {a.travel_minutes_estimate != null && <li className="text-muted">~{a.travel_minutes_estimate} min each way from base (estimate)</li>}
          {(a.min_temp_c != null || a.max_wind_kph != null) && (
            <li className="text-muted">Weather limits: {a.min_temp_c != null && `≥ ${a.min_temp_c}°C`} {a.max_wind_kph != null && `wind ≤ ${a.max_wind_kph} km/h`}</li>
          )}
        </ul>
        {place && (
          <div className="mt-2 text-sm">
            <div className="flex items-center gap-1.5"><MapPin className="size-3.5 text-muted" />{place.name}</div>
            {place.address && <div className="text-muted pl-5">{place.address}</div>}
            {place.coord_precision === 'approximate' && <div className="text-xs text-faint pl-5">Map position is approximate</div>}
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-3 text-sm">
          <a className="inline-flex items-center gap-1 text-accent hover:underline" href={mapsUrl(a, place)} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-3.5" />Google Maps
          </a>
          {a.links.map((l, i) => {
            const link = l as { url: string; label?: string }
            return <a key={i} className="inline-flex items-center gap-1 text-accent hover:underline" href={link.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3.5" />{link.label || 'Link'}</a>
          })}
        </div>
        <p className="mt-2 text-xs text-faint">
          {a.provenance === 'verified_source' ? 'From a verified source.' : 'Our assumptions — not verified.'} {a.source_notes}
        </p>
      </Section>

      <Section title="Opening hours" action={canEdit && <Button size="sm" variant="ghost" onClick={() => setHours(true)}><Pencil className="size-3.5" />Edit</Button>}>
        {a.hours_policy === 'not_applicable' ? <p className="text-sm text-muted">No opening hours apply.</p> : a.hours.length === 0 ? (
          <p className="text-sm text-warn">Unknown — check before going.</p>
        ) : (
          <ul className="text-sm space-y-1.5">
            {exceptions.map((h) => (
              <li key={h.id}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{h.label || h.date}</span>
                  <span>{h.closed ? 'Closed' : `${hhmm(h.opens)}–${hhmm(h.closes)}`}</span>
                  <VerificationBadge status={h.verification_status} />
                </div>
                {h.notes && <p className="text-xs text-muted">{h.notes}</p>}
                {h.source_url && <a href={h.source_url} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">Source</a>}
              </li>
            ))}
            {weekly.length > 0 && (
              <li>
                <div className="grid grid-cols-[40px_1fr_auto] gap-x-2 gap-y-0.5 text-xs">
                  {weekly.map((h) => (
                    <div key={h.id} className="contents">
                      <span className="text-muted">{WEEKDAYS[h.weekday ?? 0]}</span>
                      <span>{h.closed ? 'Closed' : `${hhmm(h.opens)}–${hhmm(h.closes)}`}</span>
                      <VerificationBadge status={h.verification_status} />
                    </div>
                  ))}
                </div>
              </li>
            )}
            {weekly.length === 0 && <li className="text-xs text-warn">Normal weekly hours unknown.</li>}
          </ul>
        )}
      </Section>

      <Section title="Group votes">
        <div className="flex items-center gap-2">
          <Button size="sm" variant={mine?.vote === 'like' ? 'primary' : 'secondary'} onClick={() => void vote('like')} aria-pressed={mine?.vote === 'like'}><ThumbsUp className="size-3.5" />Like</Button>
          <Button size="sm" variant={mine?.vote === 'skip' ? 'primary' : 'secondary'} onClick={() => void vote('skip')} aria-pressed={mine?.vote === 'skip'}><ThumbsDown className="size-3.5" />Skip</Button>
          <IconButton label={mine?.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => void favorite()}>
            <Star className={cn('size-4', mine?.favorite && 'fill-amber-400 text-amber-400')} />
          </IconButton>
        </div>
        {a.votes.filter((v) => v.vote !== 'neutral').length > 0 && (
          <ul className="mt-2 text-sm space-y-0.5">
            {a.votes.filter((v) => v.vote !== 'neutral').map((v) => (
              <li key={v.user_id} className="flex items-center gap-1.5">
                <Avatar id={v.user_id} name={idx.memberName.get(v.user_id) ?? '?'} size="sm" />
                {idx.memberName.get(v.user_id) ?? 'Former member'} {v.vote === 'like' ? 'likes this' : 'would skip'}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {showFit && <FitSection activity={a} />}

      <Section title="Comments">
        <Comments target={{ activity_id: a.id }} canComment />
      </Section>
      {editing && <ActivityFormDialog activity={a} onClose={() => setEditing(false)} />}
      {hours && <HoursDialog activity={a} onClose={() => setHours(false)} />}
    </>
  )
}

function FitSection({ activity }: { activity: Activity }) {
  const { idx } = useTrip()
  const fit = useSlotFit(activity.id)
  const [all, setAll] = useState(false)
  if (!idx) return null
  const rows = [...(fit.data ?? [])].sort((a, b) => (a.status === 'blocked' ? 1 : 0) - (b.status === 'blocked' ? 1 : 0) || b.score - a.score)
  return (
    <Section title="Where it fits">
      {fit.loading && !fit.data ? <Spinner /> : (
        <ul className="space-y-2">
          {(all ? rows : rows.slice(0, 4)).map((r) => {
            const s = idx.slot.get(r.slot_id)
            if (!s) return null
            return (
              <li key={r.slot_id}>
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium">{fmtDate(s.date)} {s.name}</span>
                  <EvalBadge status={r.status} score={r.score} />
                </div>
                <ReasonList reasons={r.reasons.filter((x) => x.severity === 'block' || x.severity === 'warn')} max={2} compact />
              </li>
            )
          })}
          {rows.length > 4 && <li><button className="text-xs text-accent hover:underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length} slots`}</button></li>}
          {rows.length === 0 && <Empty title="No time slots yet" />}
        </ul>
      )}
    </Section>
  )
}
