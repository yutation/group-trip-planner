import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import * as api from '@/api/endpoints'
import type { Constraint, ConstraintKind } from '@/api/types'
import { RuleChip } from '@/components/board/ItineraryBoard'
import { Badge, Button, Checkbox, Dialog, Field, IconButton, Input, Select, Textarea } from '@/components/ui'
import { run } from '@/lib/actions'
import { fmtDate, fmtRange } from '@/lib/utils'
import { useTrip } from '@/store/trip'

const PROVENANCE: Record<string, string> = { manual: 'Manual', derived: 'Derived', user_assumption: 'Assumption', verified_source: 'Verified' }

/** List and edit hard rules and soft preferences. */
export function RulesView({ canEdit }: { canEdit: boolean }) {
  const { snap, idx } = useTrip()
  const [editing, setEditing] = useState<Constraint | 'new' | null>(null)
  if (!snap || !idx) return null
  const scopeLabel = (c: Constraint) => {
    if (c.scope === 'trip') return 'Whole trip'
    if (c.scope === 'date') return c.scope_date ? fmtDate(c.scope_date) : 'Date'
    if (c.scope === 'slot') {
      const s = c.slot_id ? idx.slot.get(c.slot_id) : undefined
      return s ? `${fmtDate(s.date)} ${s.name}` : 'Slot'
    }
    return idx.activity.get(c.activity_id ?? '')?.title ?? 'Activity'
  }
  const sorted = [...snap.constraints].sort((a, b) => (a.scope_date ?? '').localeCompare(b.scope_date ?? '') || a.scope.localeCompare(b.scope))

  async function toggle(c: Constraint) {
    await run(() => api.constraints.update(snap!.trip.id, c.id, { expected_revision: c.revision, enabled: !c.enabled }))
    void useTrip.getState().reloadSnapshot()
  }
  async function remove(c: Constraint) {
    if (!confirm('Delete this rule?')) return
    await run(() => api.constraints.remove(snap!.trip.id, c.id), 'Rule deleted')
    void useTrip.getState().reloadSnapshot()
  }

  return (
    <div className="p-4 max-w-3xl">
      <div className="flex items-center gap-2 mb-1">
        <h2 className="font-semibold">Rules & preferences</h2>
        {canEdit && <Button size="sm" variant="primary" className="ml-auto" onClick={() => setEditing('new')}><Plus className="size-3.5" />Add rule</Button>}
      </div>
      <p className="text-sm text-muted mb-4">
        <b>Rules</b> (hard) block scheduling unless someone overrides them with a reason. <b>Preferences</b> (soft) only change the ranking.
      </p>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {sorted.length === 0 && <li className="p-4 text-sm text-muted">No rules yet.</li>}
        {sorted.map((c) => (
          <li key={c.id} className={`flex items-start gap-3 p-3 ${c.enabled ? '' : 'opacity-50'}`}>
            <div className="w-32 shrink-0 text-xs text-muted pt-0.5">{scopeLabel(c)}</div>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <RuleChip c={c} />
                <Badge className="bg-info-soft text-muted">{c.strength === 'hard' ? 'Rule' : 'Preference'}</Badge>
                <Badge className="bg-info-soft text-muted">{PROVENANCE[c.provenance] ?? c.provenance}</Badge>
              </div>
              {c.note && <p className="text-sm text-muted">{c.note}</p>}
            </div>
            {canEdit && (
              <div className="flex items-center gap-1">
                <Checkbox label={<span className="sr-only">Enabled</span>} checked={c.enabled} onChange={() => void toggle(c)} />
                <IconButton size="sm" label="Edit rule" onClick={() => setEditing(c)}><Pencil className="size-3.5" /></IconButton>
                <IconButton size="sm" label="Delete rule" onClick={() => void remove(c)}><Trash2 className="size-3.5" /></IconButton>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing && <RuleDialog rule={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

const LIST_KINDS: Record<string, string[]> = {
  distance_class_in: ['local', 'nearby', 'daytrip'],
  environment_in: ['indoor', 'outdoor', 'mixed'],
}

function RuleDialog({ rule, onClose }: { rule?: Constraint; onClose: () => void }) {
  const { snap, idx } = useTrip()
  const [kinds, setKinds] = useState<ConstraintKind[]>([])
  const v = rule?.value as unknown
  const [f, setF] = useState({
    scope: rule?.scope ?? 'date',
    scope_date: rule?.scope_date ?? snap?.trip.start_date ?? '',
    slot_id: rule?.slot_id ?? snap?.slots[0]?.id ?? '',
    activity_id: rule?.activity_id ?? snap?.activities[0]?.id ?? '',
    kind: rule?.kind ?? 'distance_class_in',
    strength: rule?.strength ?? 'hard',
    list: new Set<string>(Array.isArray(v) ? (v as string[]) : []),
    time: typeof v === 'object' && v && !Array.isArray(v) ? String((v as { time?: string }).time ?? '').slice(0, 5) : '',
    buffer: typeof v === 'object' && v && !Array.isArray(v) ? String((v as { buffer_minutes?: number }).buffer_minutes ?? '') : '',
    text: v == null || typeof v === 'object' ? (Array.isArray(v) ? (v as string[]).join(', ') : '') : String(v),
    note: rule?.note ?? '',
    provenance: rule?.provenance ?? 'manual',
  })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (snap) api.constraints.kinds(snap.trip.id).then(setKinds).catch(() => undefined)
  }, [snap])
  if (!snap || !idx) return null

  const value = (): unknown => {
    if (LIST_KINDS[f.kind]) return [...f.list]
    if (f.kind === 'must_finish_by') return { time: f.time || null, buffer_minutes: f.buffer ? Number(f.buffer) : 0 }
    if (f.kind === 'earliest_start') return { time: f.time || null }
    if (['minimum_group_size', 'max_duration_minutes'].includes(f.kind)) return f.text ? Number(f.text) : null
    if (['category_in', 'category_not_in', 'exclusive_with'].includes(f.kind)) return f.text.split(',').map((x) => x.trim()).filter(Boolean)
    return null
  }

  async function save() {
    setBusy(true)
    const ok = rule
      ? await run(() => api.constraints.update(snap!.trip.id, rule.id, { expected_revision: rule.revision, strength: f.strength as 'hard' | 'soft', value: value(), note: f.note, provenance: f.provenance as 'manual' }), 'Rule saved')
      : await run(() => api.constraints.create(snap!.trip.id, {
          scope: f.scope, kind: f.kind, strength: f.strength, value: value(), note: f.note, provenance: f.provenance, enabled: true, operator: 'eq',
          scope_date: f.scope === 'date' ? f.scope_date : null, slot_id: f.scope === 'slot' ? f.slot_id : null,
          activity_id: f.scope === 'activity' ? f.activity_id : null,
        } as never), 'Rule added')
    setBusy(false)
    if (ok) {
      void useTrip.getState().reloadSnapshot()
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={rule ? 'Edit rule' : 'Add rule'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={() => void save()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Applies to">{(id) => (
          <Select id={id} disabled={!!rule} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as typeof f.scope })}>
            <option value="trip">Whole trip</option><option value="date">A day</option><option value="slot">A time slot</option><option value="activity">An activity</option>
          </Select>
        )}</Field>
        {f.scope === 'date' && <Field label="Day">{(id) => <Select id={id} disabled={!!rule} value={f.scope_date} onChange={(e) => setF({ ...f, scope_date: e.target.value })}>{idx.dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}</Select>}</Field>}
        {f.scope === 'slot' && <Field label="Slot">{(id) => <Select id={id} disabled={!!rule} value={f.slot_id} onChange={(e) => setF({ ...f, slot_id: e.target.value })}>{snap.slots.map((s) => <option key={s.id} value={s.id}>{fmtDate(s.date)} {s.name} {fmtRange(s.start_time, s.end_time)}</option>)}</Select>}</Field>}
        {f.scope === 'activity' && <Field label="Activity">{(id) => <Select id={id} disabled={!!rule} value={f.activity_id} onChange={(e) => setF({ ...f, activity_id: e.target.value })}>{snap.activities.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</Select>}</Field>}
        {f.scope === 'trip' && <div />}
        <Field label="Type" className="col-span-2" hint={kinds.find((k) => k.kind === f.kind)?.description}>{(id) => (
          <Select id={id} disabled={!!rule} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {(kinds.length ? kinds : [{ kind: f.kind, description: '' }]).map((k) => <option key={k.kind} value={k.kind}>{k.kind.replace(/_/g, ' ')}</option>)}
          </Select>
        )}</Field>
        <Field label="Strength">{(id) => (
          <Select id={id} value={f.strength} onChange={(e) => setF({ ...f, strength: e.target.value as 'hard' | 'soft' })}>
            <option value="hard">Rule (blocks)</option><option value="soft">Preference (ranks)</option>
          </Select>
        )}</Field>
        <Field label="Source">{(id) => (
          <Select id={id} value={f.provenance} onChange={(e) => setF({ ...f, provenance: e.target.value as typeof f.provenance })}>
            {Object.entries(PROVENANCE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        )}</Field>
        {LIST_KINDS[f.kind] && (
          <fieldset className="col-span-2 flex gap-4">
            <legend className="text-xs font-medium text-muted mb-1">Allowed values</legend>
            {LIST_KINDS[f.kind].map((x) => (
              <Checkbox key={x} label={x} checked={f.list.has(x)} onChange={(on) => { const n = new Set(f.list); if (on) n.add(x); else n.delete(x); setF({ ...f, list: n }) }} />
            ))}
          </fieldset>
        )}
        {(f.kind === 'must_finish_by' || f.kind === 'earliest_start') && (
          <Field label="Time (leave empty if not known yet)">{(id) => <Input id={id} type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />}</Field>
        )}
        {f.kind === 'must_finish_by' && <Field label="Buffer (minutes)">{(id) => <Input id={id} type="number" min={0} value={f.buffer} onChange={(e) => setF({ ...f, buffer: e.target.value })} />}</Field>}
        {['minimum_group_size', 'max_duration_minutes', 'category_in', 'category_not_in', 'exclusive_with'].includes(f.kind) && (
          <Field label={f.kind.includes('category') ? 'Categories (comma separated)' : f.kind === 'exclusive_with' ? 'Activity IDs (comma separated)' : 'Number'} className="col-span-2">
            {(id) => <Input id={id} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />}
          </Field>
        )}
        <Field label="Note" className="col-span-2">{(id) => <Textarea id={id} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
      </div>
    </Dialog>
  )
}
