import { useState, type FormEvent } from 'react'
import * as api from '@/api/endpoints'
import type { Slot } from '@/api/types'
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from '@/components/ui'
import { run } from '@/lib/actions'
import { fmtDate } from '@/lib/utils'
import { useTrip } from '@/store/trip'

const KINDS = ['morning', 'afternoon', 'evening', 'full_day', 'custom'] as const
const DISTANCES = ['local', 'nearby', 'daytrip']

export function SlotDialog({ slot, date, onClose }: { slot?: Slot; date?: string; onClose: () => void }) {
  const { snap, idx } = useTrip()
  const [f, setF] = useState({
    date: slot?.date ?? date ?? '',
    name: slot?.name ?? 'Custom',
    kind: (slot?.kind ?? 'custom') as (typeof KINDS)[number],
    start_time: slot?.start_time.slice(0, 5) ?? '10:00',
    end_time: slot?.end_time.slice(0, 5) ?? '12:00',
    notes: slot?.notes ?? '',
    is_locked: slot?.is_locked ?? false,
    allowed: new Set(slot?.allowed_distance_classes ?? []),
    radius: slot?.max_radius_km != null ? String(slot.max_radius_km) : '',
  })
  const [busy, setBusy] = useState(false)
  if (!snap || !idx) return null

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const body = {
      date: f.date, name: f.name, kind: f.kind, start_time: f.start_time, end_time: f.end_time, notes: f.notes,
      is_locked: f.is_locked, allowed_distance_classes: f.allowed.size ? [...f.allowed] : null,
      max_radius_km: f.radius ? Number(f.radius) : null,
    }
    const ok = slot
      ? await run(() => api.slots.update(snap!.trip.id, slot.id, { expected_revision: slot.revision, ...body }), 'Slot saved')
      : await run(() => api.slots.create(snap!.trip.id, body), 'Slot added')
    setBusy(false)
    if (ok) {
      void useTrip.getState().reloadSnapshot()
      onClose()
    }
  }

  async function remove() {
    if (!slot || !confirm(`Delete ${slot.name} on ${fmtDate(slot.date)}? Items in it keep their times.`)) return
    if (await run(() => api.slots.remove(snap!.trip.id, slot.id).then(() => true), 'Slot deleted')) {
      void useTrip.getState().reloadSnapshot()
      onClose()
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={slot ? 'Edit time slot' : 'Add time slot'}
      footer={
        <>
          {slot && <Button variant="ghost" className="mr-auto text-danger" onClick={() => void remove()}>Delete slot</Button>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="slot-form" busy={busy}>Save</Button>
        </>
      }>
      <form id="slot-form" onSubmit={submit} className="grid grid-cols-2 gap-3">
        <Field label="Day">{(id) => (
          <Select id={id} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })}>
            {idx.dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
          </Select>
        )}</Field>
        <Field label="Name">{(id) => <Input id={id} required maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Starts">{(id) => <Input id={id} type="time" required value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} />}</Field>
        <Field label="Ends">{(id) => <Input id={id} type="time" required value={f.end_time} onChange={(e) => setF({ ...f, end_time: e.target.value })} />}</Field>
        <Field label="Kind">{(id) => (
          <Select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as (typeof KINDS)[number] })}>
            {KINDS.map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}
          </Select>
        )}</Field>
        <Field label="Max distance from base (km)" hint="Hard limit; leave empty for none">{(id) => <Input id={id} inputMode="decimal" value={f.radius} onChange={(e) => setF({ ...f, radius: e.target.value })} />}</Field>
        <fieldset className="col-span-2">
          <legend className="text-xs font-medium text-muted mb-1">Allowed distance (hard rule; none checked = any)</legend>
          <div className="flex gap-4">
            {DISTANCES.map((d) => (
              <Checkbox key={d} label={d === 'daytrip' ? 'day trip' : d} checked={f.allowed.has(d)} onChange={(v) => {
                const n = new Set(f.allowed)
                if (v) n.add(d)
                else n.delete(d)
                setF({ ...f, allowed: n })
              }} />
            ))}
          </div>
        </fieldset>
        <Field label="Notes" className="col-span-2">{(id) => <Textarea id={id} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />}</Field>
        <div className="col-span-2"><Checkbox label="Lock this slot (nothing new can be scheduled without an override)" checked={f.is_locked} onChange={(v) => setF({ ...f, is_locked: v })} /></div>
      </form>
    </Dialog>
  )
}
