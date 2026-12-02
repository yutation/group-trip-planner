import { Search } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { ApiError } from '@/api/client'
import * as api from '@/api/endpoints'
import type { Activity } from '@/api/types'
import { TagChip } from '@/components/common'
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from '@/components/ui'
import { handleError, run } from '@/lib/actions'
import { ACTIVITY_TYPES, DIMENSION_LABEL } from '@/lib/labels'
import { useTrip } from '@/store/trip'

const DIMS = ['environment', 'distance', 'weather_suitability', 'category', 'custom']

export function ActivityFormDialog({ activity, onClose }: { activity?: Activity; onClose: () => void }) {
  const { snap, idx } = useTrip()
  const place = activity?.place_id ? idx?.place.get(activity.place_id) : undefined
  const [f, setF] = useState({
    title: activity?.title ?? '',
    description: activity?.description ?? '',
    activity_type: activity?.activity_type ?? 'sightseeing',
    priority: activity?.priority ?? 'optional',
    dmin: activity?.duration_min_minutes?.toString() ?? '',
    dmax: activity?.duration_max_minutes?.toString() ?? '',
    cost: activity?.cost_estimate?.toString() ?? '',
    currency: activity?.cost_currency ?? ((snap?.trip.settings as { currency?: string })?.currency ?? 'USD'),
    tags: new Set(activity?.tag_ids ?? []),
    car: activity?.requirements.includes('car_or_transit_plan') ?? false,
    min_temp: activity?.min_temp_c?.toString() ?? '',
    max_temp: activity?.max_temp_c?.toString() ?? '',
    max_wind: activity?.max_wind_kph?.toString() ?? '',
    travel: activity?.travel_minutes_estimate?.toString() ?? '',
    photo_url: activity?.photo_url ?? '',
    link: (activity?.links?.[0] as { url?: string } | undefined)?.url ?? '',
    source_notes: activity?.source_notes ?? '',
    provenance: activity?.provenance ?? 'user_assumption',
    place_id: activity?.place_id ?? '',
    place_mode: 'existing' as 'existing' | 'new',
    p_name: place?.name ?? '',
    p_address: '',
    p_lat: '',
    p_lon: '',
  })
  const [geo, setGeo] = useState<{ name: string; lat: number; lon: number }[] | null>(null)
  const [geoMsg, setGeoMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!snap || !idx) return null
  const num = (v: string) => (v.trim() === '' ? null : Number(v))

  async function lookup() {
    setGeoMsg(null)
    try {
      const r = await api.places.geocode(f.p_address || f.p_name)
      setGeo(r.results)
      if (!r.results.length) setGeoMsg('No matches.')
    } catch (e) {
      setGeoMsg(e instanceof ApiError ? e.message : 'Lookup failed.')
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      let placeId: string | null = f.place_id || null
      if (f.place_mode === 'new' && f.p_name.trim()) {
        const p = await api.places.create(snap!.trip.id, {
          name: f.p_name.trim(), address: f.p_address, lat: num(f.p_lat), lon: num(f.p_lon),
          coord_precision: f.p_lat && f.p_lon ? 'approximate' : 'unknown',
        })
        placeId = p.id
      }
      const body = {
        title: f.title, description: f.description, activity_type: f.activity_type, priority: f.priority as Activity['priority'] as never,
        duration_min_minutes: num(f.dmin), duration_max_minutes: num(f.dmax), cost_estimate: num(f.cost), cost_currency: f.currency,
        tag_ids: [...f.tags], requirements: f.car ? ['car_or_transit_plan'] : [], min_temp_c: num(f.min_temp),
        max_temp_c: num(f.max_temp), max_wind_kph: num(f.max_wind), travel_minutes_estimate: num(f.travel),
        photo_url: f.photo_url, links: f.link ? [{ label: 'Link', url: f.link }] : [], source_notes: f.source_notes,
        provenance: f.provenance as never, place_id: placeId,
      }
      const ok = activity
        ? await run(() => api.activities.update(snap!.trip.id, activity.id, { expected_revision: activity.revision, ...body }), 'Saved')
        : await run(() => api.activities.create(snap!.trip.id, body), 'Activity added')
      if (ok) {
        void useTrip.getState().reloadSnapshot()
        if (!activity) useTrip.getState().select({ kind: 'activity', id: (ok as Activity).id })
        onClose()
      }
    } catch (err) {
      handleError(err)
    } finally {
      setBusy(false)
    }
  }

  const toggle = (id: string) => {
    const n = new Set(f.tags)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setF({ ...f, tags: n })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={activity ? `Edit ${activity.title}` : 'Add an activity'}
      description="Estimates are fine — mark what's verified vs. assumed."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="activity-form" busy={busy}>{activity ? 'Save' : 'Add activity'}</Button>
        </>
      }>
      <form id="activity-form" onSubmit={submit} className="grid grid-cols-2 gap-3">
        <Field label="Title" className="col-span-2">{(id) => <Input id={id} required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />}</Field>
        <Field label="Description" className="col-span-2">{(id) => <Textarea id={id} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Type">{(id) => <Select id={id} value={f.activity_type} onChange={(e) => setF({ ...f, activity_type: e.target.value })}>{ACTIVITY_TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}</Select>}</Field>
        <Field label="Priority">{(id) => (
          <Select id={id} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            <option value="must_do">Must do</option><option value="preferred">Preferred</option><option value="optional">Optional</option>
          </Select>
        )}</Field>
        <Field label="Shortest duration (min)">{(id) => <Input id={id} type="number" min={0} max={1440} value={f.dmin} onChange={(e) => setF({ ...f, dmin: e.target.value })} />}</Field>
        <Field label="Longest duration (min)">{(id) => <Input id={id} type="number" min={0} max={1440} value={f.dmax} onChange={(e) => setF({ ...f, dmax: e.target.value })} />}</Field>

        <fieldset className="col-span-2 rounded-lg border border-line p-3 space-y-2">
          <legend className="px-1 text-xs font-medium text-muted">Place</legend>
          <div className="flex gap-4 text-sm">
            <label className="inline-flex items-center gap-1.5"><input type="radio" checked={f.place_mode === 'existing'} onChange={() => setF({ ...f, place_mode: 'existing' })} />Existing place</label>
            <label className="inline-flex items-center gap-1.5"><input type="radio" checked={f.place_mode === 'new'} onChange={() => setF({ ...f, place_mode: 'new' })} />New place</label>
          </div>
          {f.place_mode === 'existing' ? (
            <Select aria-label="Place" value={f.place_id} onChange={(e) => setF({ ...f, place_id: e.target.value })}>
              <option value="">No place (e.g. at home)</option>
              {snap.places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Input aria-label="Place name" placeholder="Name" value={f.p_name} onChange={(e) => setF({ ...f, p_name: e.target.value })} />
              <div className="flex gap-1">
                <Input aria-label="Address" placeholder="Address" value={f.p_address} onChange={(e) => setF({ ...f, p_address: e.target.value })} />
                <Button type="button" size="sm" className="h-9" onClick={() => void lookup()} title="Look up coordinates"><Search className="size-3.5" /></Button>
              </div>
              <Input aria-label="Latitude" placeholder="Latitude" inputMode="decimal" value={f.p_lat} onChange={(e) => setF({ ...f, p_lat: e.target.value })} />
              <Input aria-label="Longitude" placeholder="Longitude" inputMode="decimal" value={f.p_lon} onChange={(e) => setF({ ...f, p_lon: e.target.value })} />
              {geoMsg && <p className="col-span-2 text-xs text-muted">{geoMsg}</p>}
              {geo && geo.length > 0 && (
                <ul className="col-span-2 text-xs space-y-1">
                  {geo.map((g) => (
                    <li key={`${g.lat},${g.lon}`}>
                      <button type="button" className="text-left text-accent hover:underline" onClick={() => { setF({ ...f, p_lat: String(g.lat), p_lon: String(g.lon), p_address: f.p_address || g.name }); setGeo(null) }}>{g.name}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </fieldset>

        <fieldset className="col-span-2 space-y-2">
          <legend className="text-xs font-medium text-muted">Tags</legend>
          {DIMS.map((d) => {
            const ts = snap.tags.filter((t) => t.dimension === d)
            if (!ts.length) return null
            return (
              <div key={d} className="flex flex-wrap items-center gap-1">
                <span className="w-20 text-[11px] uppercase tracking-wide text-faint">{DIMENSION_LABEL[d] ?? d}</span>
                {ts.map((t) => <TagChip key={t.id} tag={t} active={f.tags.has(t.id)} onClick={() => toggle(t.id)} />)}
              </div>
            )
          })}
        </fieldset>

        <Field label="Cost estimate">{(id) => <Input id={id} type="number" min={0} step="any" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />}</Field>
        <Field label="Currency">{(id) => <Input id={id} maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} />}</Field>
        <Field label="Coldest OK (°C)">{(id) => <Input id={id} type="number" step="any" value={f.min_temp} onChange={(e) => setF({ ...f, min_temp: e.target.value })} />}</Field>
        <Field label="Max wind (km/h)">{(id) => <Input id={id} type="number" min={0} step="any" value={f.max_wind} onChange={(e) => setF({ ...f, max_wind: e.target.value })} />}</Field>
        <Field label="Travel time from base, one way (min)" hint="Your estimate">{(id) => <Input id={id} type="number" min={0} value={f.travel} onChange={(e) => setF({ ...f, travel: e.target.value })} />}</Field>
        <Field label="Link">{(id) => <Input id={id} type="url" placeholder="https://" value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} />}</Field>
        <div className="col-span-2"><Checkbox label="Needs a car or transit plan" checked={f.car} onChange={(v) => setF({ ...f, car: v })} /></div>
        <Field label="Source notes" className="col-span-2">{(id) => <Textarea id={id} value={f.source_notes} onChange={(e) => setF({ ...f, source_notes: e.target.value })} />}</Field>
        <Field label="Information is">{(id) => (
          <Select id={id} value={f.provenance} onChange={(e) => setF({ ...f, provenance: e.target.value })}>
            <option value="user_assumption">Our assumption</option><option value="verified_source">From a verified source</option>
          </Select>
        )}</Field>
      </form>
    </Dialog>
  )
}
