import { Download, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import * as api from '@/api/endpoints'
import type { TripSettings } from '@/api/types'
import { Button, Checkbox, Dialog, Field, IconButton, Input, Select, Textarea } from '@/components/ui'
import { errorMessage, run } from '@/lib/actions'
import { downloadUrl } from '@/lib/utils'
import { useTrip } from '@/store/trip'

const WEIGHT_LABELS: Record<string, string> = { weather: 'Weather fit', interest: 'Group interest', distance: 'Distance / travel', priority: 'Priority', schedule: 'Schedule fit' }
const TIMEZONES: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC']

type Settings = Omit<TripSettings, 'weights' | 'holidays'> & { weights: Record<string, number>; holidays: { date: string; name: string }[] }

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { snap } = useTrip()
  const nav = useNavigate()
  const trip = snap!.trip
  const s0 = trip.settings as unknown as Settings
  const [f, setF] = useState({
    name: trip.name, description: trip.description, start_date: trip.start_date, end_date: trip.end_date, timezone: trip.timezone,
    base_name: trip.base_name, base_lat: trip.base_lat?.toString() ?? '', base_lon: trip.base_lon?.toString() ?? '', status: trip.status,
  })
  const [s, setS] = useState<Settings>({
    ...s0,
    daily_start: (s0.daily_start ?? '08:00').slice(0, 5), daily_end: (s0.daily_end ?? '22:00').slice(0, 5),
    weights: { weather: 0.3, interest: 0.25, distance: 0.2, priority: 0.15, schedule: 0.1, ...(s0.weights ?? {}) },
    holidays: s0.holidays ?? [], arrival: s0.arrival ?? { time_unknown: true }, departure: s0.departure ?? { time_unknown: true },
  } as Settings)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const owner = snap!.role === 'owner'
  const canEdit = snap!.role !== 'viewer'
  const num = (v: string) => (v.trim() === '' ? null : Number(v))

  async function save() {
    setBusy(true)
    const settings = {
      ...s,
      arrival: { ...s.arrival, time: s.arrival.time_unknown ? null : s.arrival.time || null },
      departure: { ...s.departure, time: s.departure.time_unknown ? null : s.departure.time || null },
    }
    const ok = await run(() => api.trips.update(trip.id, {
      expected_revision: trip.details_revision, name: f.name, description: f.description, start_date: f.start_date, end_date: f.end_date,
      timezone: f.timezone, base_name: f.base_name, base_lat: num(f.base_lat), base_lon: num(f.base_lon),
      ...(owner && f.status !== trip.status ? { status: f.status } : {}), settings,
    }), 'Trip settings saved')
    setBusy(false)
    if (ok) {
      void useTrip.getState().reloadSnapshot()
      onClose()
    }
  }

  async function del() {
    try {
      await api.trips.remove(trip.id, confirm)
      toast.success('Trip deleted')
      nav('/')
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const edge = (key: 'arrival' | 'departure', label: string) => (
    <fieldset className="col-span-2 grid grid-cols-3 gap-2 items-end">
      <legend className="text-xs font-medium text-muted mb-1">{label}</legend>
      <Input aria-label={`${label} date`} type="date" value={s[key].date ?? ''} onChange={(e) => setS({ ...s, [key]: { ...s[key], date: e.target.value || null } })} />
      <Input aria-label={`${label} time`} type="time" disabled={s[key].time_unknown} value={(s[key].time ?? '').slice(0, 5)} onChange={(e) => setS({ ...s, [key]: { ...s[key], time: e.target.value } })} />
      <Checkbox label="Time not set" checked={!!s[key].time_unknown} onChange={(v) => setS({ ...s, [key]: { ...s[key], time_unknown: v } })} />
      <Input aria-label={`${label} note`} className="col-span-3" placeholder="Note" value={s[key].note ?? ''} onChange={(e) => setS({ ...s, [key]: { ...s[key], note: e.target.value } })} />
    </fieldset>
  )

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title="Trip settings"
      footer={canEdit ? <><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={() => void save()}>Save</Button></> : <Button onClick={onClose}>Close</Button>}>
      <fieldset disabled={!canEdit} className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2">{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Description" className="col-span-2">{(id) => <Textarea id={id} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Start date">{(id) => <Input id={id} type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />}</Field>
        <Field label="End date">{(id) => <Input id={id} type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />}</Field>
        <Field label="Timezone">{(id) => <Select id={id} value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>{TIMEZONES.map((z) => <option key={z}>{z}</option>)}</Select>}</Field>
        <Field label="Status" hint={owner ? undefined : 'Only owners can change this'}>{(id) => (
          <Select id={id} disabled={!owner} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="planning">Planning</option><option value="active">Happening now</option><option value="archived">Archived</option>
          </Select>
        )}</Field>
        <Field label="Base" className="col-span-2">{(id) => <Input id={id} value={f.base_name} onChange={(e) => setF({ ...f, base_name: e.target.value })} />}</Field>
        <Field label="Base latitude">{(id) => <Input id={id} inputMode="decimal" value={f.base_lat} onChange={(e) => setF({ ...f, base_lat: e.target.value })} />}</Field>
        <Field label="Base longitude">{(id) => <Input id={id} inputMode="decimal" value={f.base_lon} onChange={(e) => setF({ ...f, base_lon: e.target.value })} />}</Field>

        <h3 className="col-span-2 mt-2 text-xs font-semibold uppercase tracking-wide text-muted">Planning</h3>
        <Field label="Usual day starts">{(id) => <Input id={id} type="time" value={s.daily_start as string} onChange={(e) => setS({ ...s, daily_start: e.target.value })} />}</Field>
        <Field label="Usual day ends">{(id) => <Input id={id} type="time" value={s.daily_end as string} onChange={(e) => setS({ ...s, daily_end: e.target.value })} />}</Field>
        <Field label="Pace">{(id) => (
          <Select id={id} value={s.pace} onChange={(e) => setS({ ...s, pace: e.target.value as Settings['pace'] })}>
            <option value="relaxed">Relaxed (≤ 6 h/day)</option><option value="moderate">Moderate (≤ 9 h/day)</option><option value="packed">Packed (≤ 12 h/day)</option>
          </Select>
        )}</Field>
        <Field label="Buffer between plans (min)">{(id) => <Input id={id} type="number" min={0} max={240} value={s.buffer_minutes} onChange={(e) => setS({ ...s, buffer_minutes: Number(e.target.value) })} />}</Field>
        {edge('arrival', 'Arrival')}
        {edge('departure', 'Departure')}
        <Field label="Car available?">{(id) => (
          <Select id={id} value={s.car_available == null ? '' : String(s.car_available)} onChange={(e) => setS({ ...s, car_available: e.target.value === '' ? null : e.target.value === 'true' })}>
            <option value="">Not confirmed</option><option value="true">Yes</option><option value="false">No</option>
          </Select>
        )}</Field>
        <Field label="Transit plan confirmed?">{(id) => (
          <Select id={id} value={s.transit_plan_confirmed == null ? '' : String(s.transit_plan_confirmed)} onChange={(e) => setS({ ...s, transit_plan_confirmed: e.target.value === '' ? null : e.target.value === 'true' })}>
            <option value="">Not confirmed</option><option value="true">Yes</option><option value="false">No</option>
          </Select>
        )}</Field>
        <Field label="Weather forecasts">{(id) => (
          <Select id={id} value={s.weather_provider} onChange={(e) => setS({ ...s, weather_provider: e.target.value as Settings['weather_provider'] })}>
            <option value="open-meteo">Open-Meteo</option><option value="none">Off</option>
          </Select>
        )}</Field>
        <Field label="Currency">{(id) => <Input id={id} maxLength={3} value={s.currency} onChange={(e) => setS({ ...s, currency: e.target.value.toUpperCase() })} />}</Field>

        <fieldset className="col-span-2">
          <legend className="text-xs font-medium text-muted mb-1">Holidays (opening hours on these days are treated as uncertain)</legend>
          <ul className="space-y-1.5">
            {s.holidays.map((h, i) => (
              <li key={i} className="flex gap-2">
                <Input aria-label="Holiday date" type="date" value={h.date} onChange={(e) => setS({ ...s, holidays: s.holidays.map((x, n) => (n === i ? { ...x, date: e.target.value } : x)) })} />
                <Input aria-label="Holiday name" value={h.name} onChange={(e) => setS({ ...s, holidays: s.holidays.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)) })} />
                <IconButton label="Remove holiday" onClick={() => setS({ ...s, holidays: s.holidays.filter((_, n) => n !== i) })}><Trash2 className="size-4" /></IconButton>
              </li>
            ))}
          </ul>
          <Button size="sm" className="mt-2" onClick={() => setS({ ...s, holidays: [...s.holidays, { date: f.start_date, name: 'Holiday' }] })}><Plus className="size-3.5" />Add holiday</Button>
        </fieldset>

        <fieldset className="col-span-2">
          <legend className="text-xs font-medium text-muted mb-1">Recommendation weights (normalized automatically)</legend>
          <div className="grid grid-cols-5 gap-2">
            {Object.keys(WEIGHT_LABELS).map((k) => (
              <Field key={k} label={WEIGHT_LABELS[k]}>{(id) => (
                <Input id={id} type="number" min={0} max={10} step={0.05} value={s.weights[k]} onChange={(e) => setS({ ...s, weights: { ...s.weights, [k]: Number(e.target.value) } })} />
              )}</Field>
            ))}
          </div>
        </fieldset>
      </fieldset>

      <div className="mt-6 rounded-lg border border-line p-3 space-y-2">
        <h3 className="text-sm font-semibold">Export</h3>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => downloadUrl(api.trips.exportUrl(trip.id))}><Download className="size-3.5" />Trip JSON</Button>
          <Button size="sm" onClick={() => downloadUrl(api.trips.csvUrl(trip.id))}><Download className="size-3.5" />Activities CSV</Button>
        </div>
      </div>
      {owner && (
        <div className="mt-4 rounded-lg border border-danger/40 p-3 space-y-2">
          <h3 className="text-sm font-semibold text-danger">Delete trip</h3>
          <p className="text-sm text-muted">This permanently deletes the trip for everyone. Export it first if you might want it back. Type the trip name to confirm.</p>
          <div className="flex gap-2">
            <Input aria-label="Type the trip name to confirm" placeholder={trip.name} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            <Button variant="danger" disabled={confirm !== trip.name} onClick={() => void del()}>Delete</Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
