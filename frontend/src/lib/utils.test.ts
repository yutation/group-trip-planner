import { newMutationId } from '@/api/client'
import type { Constraint } from '@/api/types'
import { constraintLabel, rulesFor } from './constraints'
import { addMinutes, fmtDuration, tripDates } from './utils'

const rule = (over: Partial<Constraint>): Constraint => ({
  id: 'c', scope: 'date', scope_date: '2026-11-29', slot_id: null, activity_id: null, kind: 'distance_class_in', strength: 'hard',
  operator: 'eq', value: ['local'], enabled: true, provenance: 'manual', note: '', created_by: null, revision: 1, ...over,
})

describe('utils', () => {
  it('lists every trip date inclusively', () => {
    expect(tripDates('2026-11-25', '2026-11-29')).toEqual(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'])
  })
  it('formats durations', () => {
    expect(fmtDuration(60, 120)).toBe('1h–2h')
    expect(fmtDuration(45, 45)).toBe('45m')
    expect(fmtDuration(null, null)).toBe('Duration unknown')
  })
  it('nudges times within the day', () => {
    expect(addMinutes('09:00', 15)).toBe('09:15')
    expect(addMinutes('00:10', -30)).toBe('00:00')
  })
  it('makes RFC 4122 v4 mutation ids without crypto.randomUUID', () => {
    const id = newMutationId()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newMutationId()).not.toBe(id)
  })
})

describe('constraint labels', () => {
  it('distinguishes hard rules from preferences', () => {
    expect(constraintLabel(rule({}))).toBe('Local only')
    expect(constraintLabel(rule({ strength: 'soft', value: ['daytrip', 'nearby'] }))).toBe('Prefer day trip / nearby')
  })
  it('says when a finish-by time is unknown', () => {
    expect(constraintLabel(rule({ kind: 'must_finish_by', value: { time: null, buffer_minutes: 180 } }))).toBe('Finish-by time not set (+3h buffer)')
    expect(constraintLabel(rule({ kind: 'must_finish_by', value: { time: '17:00:00', buffer_minutes: 60 } }))).toBe('Finish by 17:00 (+1h buffer)')
  })
  it('filters rules by scope and skips disabled ones', () => {
    const rules = [rule({ id: 'a' }), rule({ id: 'b', enabled: false }), rule({ id: 'c', scope: 'trip', scope_date: null })]
    expect(rulesFor(rules, { date: '2026-11-29' }).map((r) => r.id)).toEqual(['a'])
    expect(rulesFor(rules, { date: '2026-11-29', includeTrip: true }).map((r) => r.id)).toEqual(['a', 'c'])
  })
})
