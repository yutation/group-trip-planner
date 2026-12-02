import L from 'leaflet'
import { useMemo, useState } from 'react'
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet'
import { useEffect } from 'react'
import type { Activity, Item } from '@/api/types'
import { Select } from '@/components/ui'
import { fmtDate, fmtRange } from '@/lib/utils'
import { useTrip } from '@/store/trip'

interface MarkerData {
  a: Activity
  pos: [number, number] | null
  label: string
  item?: Item
}

const COLORS: Record<string, string> = { candidate: '#64748b', planned: '#0284c7', locked: '#d97706', completed: '#16a34a', skipped: '#a1a1aa', base: '#0f766e' }

function pin(color: string, label = '') {
  return L.divIcon({
    className: '',
    iconSize: [26, 26],
    iconAnchor: [13, 26],
    popupAnchor: [0, -24],
    html: `<div style="width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${color};border:2px solid white;box-shadow:0 1px 3px rgba(0,0,0,.4);display:grid;place-items:center"><span style="transform:rotate(45deg);color:white;font:600 11px system-ui">${label}</span></div>`,
  })
}

function Fit({ points }: { points: [number, number][] }) {
  const map = useMap()
  // Refit only when the set of points changes (not on every live re-render, which would undo the
  // user's own panning), and without animation so a quick day switch can't be lost mid-zoom.
  const key = points.map((p) => p.join(',')).join(';')
  useEffect(() => {
    const pts = key ? key.split(';').map((s) => s.split(',').map(Number) as [number, number]) : []
    if (pts.length === 1) map.setView(pts[0], 12, { animate: false })
    else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], animate: false })
  }, [map, key])
  return null
}

/** Activities on a map; pick a day to see its plan in order. OSM tiles with attribution. */
export function MapView() {
  const { snap, idx, select } = useTrip()
  const [day, setDay] = useState<string>('all')
  const data = useMemo(() => {
    if (!snap || !idx) return null
    const placeOf = (activityId: string) => {
      const a = idx.activity.get(activityId)
      const p = a?.place_id ? idx.place.get(a.place_id) : undefined
      return p?.lat != null && p?.lon != null ? ([p.lat, p.lon] as [number, number]) : null
    }
    if (day === 'all') {
      const markers: MarkerData[] = snap.activities.filter((a) => !a.archived).map((a) => ({ a, pos: placeOf(a.id), label: '' })).filter((m) => m.pos)
      return { markers, route: [] as [number, number][] }
    }
    const items = snap.items.filter((i) => i.local_date === day).sort((a, b) => a.local_start.localeCompare(b.local_start))
    const markers: MarkerData[] = items.map((i, n) => ({ a: idx.activity.get(i.activity_id)!, pos: placeOf(i.activity_id), label: String(n + 1), item: i })).filter((m) => m.pos && m.a)
    return { markers, route: markers.map((m) => m.pos!) }
  }, [snap, idx, day])
  if (!snap || !idx || !data) return null
  const base: [number, number] | null = snap.trip.base_lat != null && snap.trip.base_lon != null ? [snap.trip.base_lat, snap.trip.base_lon] : null
  const points = [...data.markers.map((m) => m.pos!), ...(base ? [base] : [])]
  const unmapped = (day === 'all' ? snap.activities.filter((a) => !a.archived) : snap.items.filter((i) => i.local_date === day).map((i) => idx.activity.get(i.activity_id)!))
    .filter((a) => a && !(a.place_id && idx.place.get(a.place_id)?.lat != null))

  return (
    <div className="h-full min-h-[420px] flex flex-col">
      <div className="flex items-center gap-2 p-2 border-b border-line">
        <label htmlFor="map-day" className="text-xs text-muted">Show</label>
        <Select id="map-day" className="h-8 w-48 text-sm" value={day} onChange={(e) => setDay(e.target.value)}>
          <option value="all">All activities</option>
          {idx.dates.map((d) => <option key={d} value={d}>{fmtDate(d)} plan</option>)}
        </Select>
        <span className="text-xs text-muted ml-auto">Pins are approximate. Lines are straight, not routes.</span>
      </div>
      <div className="flex-1 min-h-[360px]">
        <MapContainer center={base ?? points[0] ?? [20, 0]} zoom={base || points.length ? 11 : 2} className="h-full w-full" scrollWheelZoom>
          <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} referrerPolicy="strict-origin-when-cross-origin" />
          <Fit points={points} />
          {base && <Marker position={base} icon={pin(COLORS.base, '⌂')}><Popup>{snap.trip.base_name || 'Base'}</Popup></Marker>}
          {data.route.length > 1 && <Polyline positions={data.route} pathOptions={{ color: '#0f766e', weight: 3, dashArray: '6 6' }} />}
          {data.markers.map((m) => (
            <Marker key={`${m.a.id}-${m.label}`} position={m.pos!} icon={pin(COLORS[m.a.status] ?? COLORS.candidate, m.label)}
              eventHandlers={{ click: () => select({ kind: 'activity', id: m.a.id }) }}>
              <Popup>
                <strong>{m.a.title}</strong>
                {m.item ? <div>{fmtRange(m.item.local_start, m.item.local_end)}</div> : <div>{m.a.status}</div>}
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </div>
      {unmapped.length > 0 && <p className="p-2 text-xs text-muted border-t border-line">Not on the map (no coordinates): {unmapped.map((a) => a.title).join(', ')}</p>}
    </div>
  )
}
