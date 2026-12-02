import type { Constraint } from '@/api/types'

const DIST: Record<string, string> = { local: 'local', nearby: 'nearby', daytrip: 'day trip' }

/** Short human label for a rule, e.g. "Local only" or "Prefer indoor". */
export function constraintLabel(c: Constraint, activityTitle?: (id: string) => string | undefined): string {
  const s = rawLabel(c, activityTitle)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function rawLabel(c: Constraint, activityTitle?: (id: string) => string | undefined): string {
  const v = c.value as unknown
  const list = Array.isArray(v) ? (v as string[]) : []
  const hard = c.strength === 'hard'
  switch (c.kind) {
    case 'distance_class_in':
      return hard ? `${list.map((d) => DIST[d] ?? d).join(' / ')} only` : `Prefer ${list.map((d) => DIST[d] ?? d).join(' / ')}`
    case 'environment_in':
      return `${hard ? '' : 'Prefer '}${list.join(' / ')}`
    case 'indoor_preferred':
      return hard ? 'Indoor only' : 'Prefer indoor'
    case 'outdoor_preferred':
      return hard ? 'Outdoor only' : 'Prefer outdoor'
    case 'category_in':
      return `${hard ? 'Only' : 'Prefer'} ${list.join(', ')}`
    case 'category_not_in':
      return `No ${list.join(', ')}`
    case 'must_finish_by': {
      const o = (v ?? {}) as { time?: string | null; buffer_minutes?: number }
      const buf = o.buffer_minutes ? ` (+${Math.round(o.buffer_minutes / 60 * 10) / 10}h buffer)` : ''
      return o.time ? `Finish by ${o.time.slice(0, 5)}${buf}` : `Finish-by time not set${buf}`
    }
    case 'earliest_start':
      return `Start after ${String((v as { time?: string })?.time ?? v ?? '?').slice(0, 5)}`
    case 'not_on_holiday':
      return 'Avoid holidays'
    case 'requires_car':
      return 'Needs a car'
    case 'minimum_group_size':
      return `Needs ${v} people`
    case 'weather_dry':
      return 'Needs dry weather'
    case 'max_duration_minutes':
      return `Max ${v} min`
    case 'exclusive_with':
      return `Not same day as ${list.map((id) => activityTitle?.(id) ?? 'another activity').join(', ')}`
    case 'fixed_commitment':
      return 'Fixed commitment'
    default:
      return c.kind.replace(/_/g, ' ')
  }
}

export function rulesFor(constraints: Constraint[], opts: { date?: string; slotId?: string; activityId?: string; includeTrip?: boolean }) {
  return constraints.filter((c) =>
    c.enabled && (
      (opts.includeTrip && c.scope === 'trip') ||
      (c.scope === 'date' && opts.date && c.scope_date === opts.date) ||
      (c.scope === 'slot' && opts.slotId && c.slot_id === opts.slotId) ||
      (c.scope === 'activity' && opts.activityId && c.activity_id === opts.activityId)
    ),
  )
}
