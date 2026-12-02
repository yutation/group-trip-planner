import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { Activity, Item, Place, Snapshot, Slot, Tag } from '@/api/types'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** "14:30:00" -> "2:30 PM" (locale-aware). Wall-clock trip times, no timezone conversion. */
export function fmtTime(hms: string | null | undefined): string {
  if (!hms) return '—'
  const [h, m] = hms.split(':').map(Number)
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, 0, 1, h, m)),
  )
}

/** "2026-11-26" -> "Thu, Nov 26" */
export function fmtDate(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  const [y, mo, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' }).format(new Date(Date.UTC(y, mo - 1, d)))
}

export function fmtRange(a?: string | null, b?: string | null) {
  return `${fmtTime(a)}–${fmtTime(b)}`
}

export function fmtDuration(min?: number | null, max?: number | null): string {
  const f = (m: number) => (m >= 60 ? `${+(m / 60).toFixed(1)}h` : `${m}m`)
  if (min == null && max == null) return 'Duration unknown'
  if (min != null && max != null && min !== max) return `${f(min)}–${f(max)}`
  return f((min ?? max)!)
}

export function relTime(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const diff = (Date.now() - new Date(iso).getTime()) / 1000
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (Math.abs(diff) < 60) return 'just now'
  if (Math.abs(diff) < 3600) return rtf.format(-Math.round(diff / 60), 'minute')
  if (Math.abs(diff) < 86400) return rtf.format(-Math.round(diff / 3600), 'hour')
  return rtf.format(-Math.round(diff / 86400), 'day')
}

export function hhmm(hms: string | null | undefined): string {
  return hms ? hms.slice(0, 5) : ''
}

export function minutesOf(hms: string): number {
  const [h, m] = hms.split(':').map(Number)
  return h * 60 + m
}

export function addMinutes(hms: string, delta: number): string {
  const total = Math.max(0, Math.min(24 * 60 - 1, minutesOf(hms) + delta))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function tripDates(start: string, end: string): string[] {
  const out: string[] = []
  const d = new Date(`${start}T00:00:00Z`)
  const last = new Date(`${end}T00:00:00Z`)
  while (d <= last) {
    out.push(d.toISOString().slice(0, 10))
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = (x: number) => (x * Math.PI) / 180
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(a))
}

export function mapsUrl(activity: Activity, place?: Place | null): string {
  if (place?.lat != null && place?.lon != null) return `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`
  const q = [place?.name ?? activity.title, place?.address].filter(Boolean).join(', ')
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
}

/** Lookups built once per snapshot. */
export interface Index {
  activity: Map<string, Activity>
  place: Map<string, Place>
  tag: Map<string, Tag>
  slot: Map<string, Slot>
  itemsBySlot: Map<string | null, Item[]>
  itemsByActivity: Map<string, Item[]>
  memberName: Map<string, string>
  dates: string[]
  holidays: Map<string, string>
}

export function buildIndex(s: Snapshot): Index {
  const itemsBySlot = new Map<string | null, Item[]>()
  const itemsByActivity = new Map<string, Item[]>()
  for (const i of s.items) {
    const k = i.slot_id ?? null
    itemsBySlot.set(k, [...(itemsBySlot.get(k) ?? []), i])
    itemsByActivity.set(i.activity_id, [...(itemsByActivity.get(i.activity_id) ?? []), i])
  }
  for (const list of itemsBySlot.values()) list.sort((a, b) => a.start_at.localeCompare(b.start_at) || a.position - b.position)
  const settings = s.trip.settings as { holidays?: { date: string; name: string }[] }
  return {
    activity: new Map(s.activities.map((a) => [a.id, a])),
    place: new Map(s.places.map((p) => [p.id, p])),
    tag: new Map(s.tags.map((t) => [t.id, t])),
    slot: new Map(s.slots.map((x) => [x.id, x])),
    itemsBySlot,
    itemsByActivity,
    memberName: new Map(s.members.map((m) => [m.user.id, m.user.display_name])),
    dates: tripDates(s.trip.start_date, s.trip.end_date),
    holidays: new Map((settings.holidays ?? []).map((h) => [h.date, h.name])),
  }
}

export function tagValues(activity: Activity, idx: Index, dimension: string): string[] {
  return activity.tag_ids.map((id) => idx.tag.get(id)).filter((t): t is Tag => !!t && t.dimension === dimension).map((t) => t.value)
}

export function downloadUrl(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** Copy text; falls back for plain-HTTP origins where navigator.clipboard is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through */
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  ta.remove()
  return ok
}
