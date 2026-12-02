import { CalendarRange, Copy, FileUp, KeyRound, LogOut, MapPinned, Plus, Users } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import * as api from '@/api/endpoints'
import type { TripSummary } from '@/api/types'
import { Badge, Button, Checkbox, Dialog, Empty, Field, Input, Segmented, Select, Spinner, Textarea } from '@/components/ui'
import { errorMessage } from '@/lib/actions'
import { ROLE_LABEL } from '@/lib/labels'
import { fmtDate } from '@/lib/utils'
import { useAuth } from '@/store/auth'

const TIMEZONES: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC']

export default function TripsPage() {
  const { user, logout } = useAuth()
  const nav = useNavigate()
  const [trips, setTrips] = useState<TripSummary[] | null>(null)
  const [filter, setFilter] = useState<'current' | 'archived'>('current')
  const [creating, setCreating] = useState(false)
  const [cloning, setCloning] = useState<TripSummary | null>(null)
  const [pw, setPw] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = () => api.trips.list().then(setTrips).catch((e) => toast.error(errorMessage(e)))
  useEffect(() => {
    void load()
  }, [])

  async function importFile(file: File) {
    try {
      const data = JSON.parse(await file.text())
      const trip = await api.trips.importJson(data)
      toast.success(`Imported ${trip.name}`)
      nav(`/trips/${trip.id}`)
    } catch (e) {
      toast.error(e instanceof SyntaxError ? 'That file is not valid JSON.' : errorMessage(e))
    }
  }

  const shown = (trips ?? []).filter((t) => (filter === 'archived' ? t.status === 'archived' : t.status !== 'archived'))

  return (
    <div className="min-h-full">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto max-w-5xl flex items-center gap-3 px-4 h-14">
          <span className="grid place-items-center size-8 rounded-lg bg-accent text-accent-ink"><MapPinned className="size-4" /></span>
          <h1 className="font-semibold">Trips</h1>
          <div className="ml-auto flex items-center gap-2 text-sm">
            <span className="text-muted hidden sm:inline">{user?.display_name}</span>
            <Button size="sm" variant="ghost" onClick={() => setPw(true)}><KeyRound className="size-3.5" />Password</Button>
            <Button size="sm" variant="ghost" onClick={() => void logout()}><LogOut className="size-3.5" />Log out</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Segmented label="Show" value={filter} onChange={setFilter} options={[{ value: 'current', label: 'Current' }, { value: 'archived', label: 'Archived' }]} />
          <div className="ml-auto flex gap-2">
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = '' }} />
            <Button onClick={() => fileRef.current?.click()}><FileUp className="size-4" />Import JSON</Button>
            <Button variant="primary" onClick={() => setCreating(true)}><Plus className="size-4" />New trip</Button>
          </div>
        </div>
        {trips === null ? (
          <div className="py-16 grid place-items-center"><Spinner className="size-6" /></div>
        ) : shown.length === 0 ? (
          <Empty icon={<CalendarRange className="size-8" />} title={filter === 'archived' ? 'No archived trips' : 'No trips yet'}>
            Create a trip, import a trip file, or ask a friend for an invite link.
          </Empty>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {shown.map((t) => (
              <li key={t.id} className="group rounded-xl border border-line bg-surface p-4 hover:border-line-strong transition">
                <div className="flex items-start gap-2">
                  <Link to={`/trips/${t.id}`} className="flex-1 min-w-0">
                    <h2 className="font-semibold truncate group-hover:text-accent">{t.name}</h2>
                    <p className="text-sm text-muted">{fmtDate(t.start_date)} – {fmtDate(t.end_date, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
                    {t.base_name && <p className="text-sm text-muted truncate">{t.base_name}</p>}
                  </Link>
                  <Button size="sm" variant="ghost" onClick={() => setCloning(t)} aria-label={`Duplicate ${t.name}`}><Copy className="size-3.5" />Duplicate</Button>
                </div>
                <div className="mt-3 flex items-center gap-2 text-xs text-muted">
                  <Badge className="bg-info-soft text-muted">{ROLE_LABEL[t.role]}</Badge>
                  <span className="inline-flex items-center gap-1"><Users className="size-3" />{t.member_count}</span>
                  <span>· {t.timezone}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
      {creating && <CreateTripDialog onClose={() => setCreating(false)} onCreated={(id) => nav(`/trips/${id}`)} />}
      {pw && <PasswordDialog onClose={() => setPw(false)} />}
      {cloning && <CloneTripDialog trip={cloning} onClose={() => setCloning(null)} onDone={(id) => nav(`/trips/${id}`)} />}
    </div>
  )
}

function CreateTripDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({
    name: '', description: '', start_date: '', end_date: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', base_name: '', base_lat: '', base_lon: '', generate_slots: true,
  })
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const trip = await api.trips.create({
        name: f.name, description: f.description, start_date: f.start_date, end_date: f.end_date, timezone: f.timezone,
        base_name: f.base_name, base_lat: f.base_lat ? Number(f.base_lat) : null, base_lon: f.base_lon ? Number(f.base_lon) : null,
        travel_modes: [], generate_slots: f.generate_slots,
      } as never)
      toast.success('Trip created')
      onCreated(trip.id)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="New trip" description="Everything here can be changed later.">
      <form id="create-trip" onSubmit={submit} className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2">{(id) => <Input id={id} required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />}</Field>
        <Field label="Start date">{(id) => <Input id={id} type="date" required value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value, end_date: f.end_date || e.target.value })} />}</Field>
        <Field label="End date">{(id) => <Input id={id} type="date" required min={f.start_date} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />}</Field>
        <Field label="Timezone" className="col-span-2" hint="Times in the itinerary use this timezone.">
          {(id) => <Select id={id} value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>{TIMEZONES.map((z) => <option key={z}>{z}</option>)}</Select>}
        </Field>
        <Field label="Base (where you stay)" className="col-span-2">{(id) => <Input id={id} placeholder="City or address" value={f.base_name} onChange={(e) => setF({ ...f, base_name: e.target.value })} />}</Field>
        <Field label="Base latitude" hint="For weather and distances">{(id) => <Input id={id} inputMode="decimal" value={f.base_lat} onChange={(e) => setF({ ...f, base_lat: e.target.value })} />}</Field>
        <Field label="Base longitude">{(id) => <Input id={id} inputMode="decimal" value={f.base_lon} onChange={(e) => setF({ ...f, base_lon: e.target.value })} />}</Field>
        <Field label="Description" className="col-span-2">{(id) => <Textarea id={id} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <div className="col-span-2"><Checkbox label="Create morning / afternoon / evening slots for each day" checked={f.generate_slots} onChange={(v) => setF({ ...f, generate_slots: v })} /></div>
      </form>
      <div className="flex justify-end gap-2 mt-4">
        <Button type="button" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="create-trip" variant="primary" busy={busy}>Create trip</Button>
      </div>
    </Dialog>
  )
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (next !== again) return toast.error("New passwords don't match.")
    setBusy(true)
    try {
      await api.auth.changePassword(cur, next)
      toast.success('Password changed. Other devices were signed out.')
      onClose()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Change password">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Current password">{(id) => <Input id={id} type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} />}</Field>
        <Field label="New password" hint="At least 8 characters">{(id) => <Input id={id} type="password" autoComplete="new-password" minLength={8} required value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
        <Field label="New password again">{(id) => <Input id={id} type="password" autoComplete="new-password" minLength={8} required value={again} onChange={(e) => setAgain(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2 mt-2">
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>Change password</Button>
        </div>
      </form>
    </Dialog>
  )
}

function CloneTripDialog({ trip, onClose, onDone }: { trip: TripSummary; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState(`${trip.name} (copy)`)
  const [start, setStart] = useState('')
  const [acts, setActs] = useState(true)
  const [items, setItems] = useState(false)
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const t = await api.trips.clone(trip.id, { name, start_date: start || null, include_activities: acts, include_itinerary: acts && items })
      toast.success('Trip duplicated')
      onDone(t.id)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Duplicate ${trip.name}`} description="Members, invites, votes and comments are not copied.">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="New name">{(id) => <Input id={id} value={name} required onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="New start date (optional)" hint="All dates shift to match. Leave empty to keep the same dates.">{(id) => <Input id={id} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
        <Checkbox label="Copy activities and places" checked={acts} onChange={setActs} />
        <Checkbox label="Copy the itinerary too" checked={items && acts} disabled={!acts} onChange={setItems} />
        <div className="flex justify-end gap-2 mt-2">
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>Duplicate</Button>
        </div>
      </form>
    </Dialog>
  )
}
