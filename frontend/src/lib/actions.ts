/** User actions that mutate the trip, with optimistic updates, conflict and override handling. */
import { toast } from 'sonner'
import { ApiError, newMutationId } from '@/api/client'
import * as api from '@/api/endpoints'
import type { Item, ItemMutation, Reason } from '@/api/types'
import { useTrip } from '@/store/trip'

const store = () => useTrip.getState()

export function errorMessage(e: unknown): string {
  return e instanceof ApiError ? e.message : 'Something went wrong.'
}

/** Generic error handling for edits: conflicts open the conflict dialog, everything else toasts. */
export function handleError(e: unknown, reapply?: () => Promise<void>) {
  if (e instanceof ApiError && e.code === 'stale_revision') {
    const details = e.details as { current?: unknown } | null
    store().setConflict({
      title: 'Someone else changed this first',
      message: `${e.message} Your change was not saved. Review the latest version, then reapply your change or discard it.`,
      current: details?.current,
      reapply,
    })
    void store().reloadSnapshot()
    return
  }
  toast.error(errorMessage(e))
  if (e instanceof ApiError && (e.status === 404 || e.status === 409)) void store().reloadSnapshot()
}

/** Run an edit and report errors. Returns undefined if it failed. */
export async function run<T>(fn: () => Promise<T>, success?: string, reapply?: () => Promise<void>): Promise<T | undefined> {
  try {
    const out = await fn()
    if (success) toast.success(success)
    return out
  } catch (e) {
    handleError(e, reapply)
    return undefined
  }
}

function blockedReasons(e: unknown): Reason[] | null {
  if (e instanceof ApiError && e.code === 'placement_blocked') {
    return ((e.details as { reasons?: Reason[] } | null)?.reasons ?? []) as Reason[]
  }
  return null
}

function reportWarnings(r: ItemMutation, verb: string) {
  const title = store().idx?.activity.get(r.item?.activity_id ?? '')?.title ?? 'Item'
  const warns = r.evaluation?.reasons.filter((x) => x.severity === 'warn') ?? []
  if (warns.length) toast.warning(`${title} ${verb} — ${warns.length} thing${warns.length > 1 ? 's' : ''} to check`, {
    description: warns.slice(0, 2).map((w) => w.message).join(' '),
  })
  else toast.success(`${title} ${verb}`)
}

export interface Placement {
  slot_id?: string | null
  local_date?: string
  start_time?: string
  end_time?: string
}

export async function scheduleActivity(activityId: string, placement: Placement, extra: { override_reason?: string; locked?: boolean; notes?: string } = {}) {
  const tripId = store().tripId!
  const mid = newMutationId()
  store().trackMutation(mid)
  try {
    const r = await api.itinerary.create(tripId, { activity_id: activityId, ...placement, ...extra }, mid)
    if (r.item) store().replaceItem(r.item)
    reportWarnings(r, extra.override_reason ? 'scheduled with override' : 'scheduled')
    return r
  } catch (e) {
    const reasons = blockedReasons(e)
    if (reasons) {
      const title = store().idx?.activity.get(activityId)?.title ?? 'This activity'
      store().setOverride({
        title: `${title} conflicts with a hard rule`,
        reasons,
        onConfirm: async (reason) => {
          await scheduleActivity(activityId, placement, { ...extra, override_reason: reason })
        },
      })
      return undefined
    }
    handleError(e)
    return undefined
  }
}

export async function moveItem(item: Item, placement: Placement, overrideReason?: string): Promise<boolean> {
  const tripId = store().tripId!
  const rollback = store().optimistic((s) => ({
    ...s,
    items: s.items.map((i) =>
      i.id === item.id
        ? { ...i, slot_id: placement.slot_id !== undefined ? placement.slot_id : i.slot_id,
            local_date: placement.local_date ?? (placement.slot_id ? s.slots.find((x) => x.id === placement.slot_id)?.date ?? i.local_date : i.local_date),
            local_start: placement.start_time ? `${placement.start_time}:00` : i.local_start,
            local_end: placement.end_time ? `${placement.end_time}:00` : i.local_end }
        : i,
    ),
  }))
  const mid = newMutationId()
  store().trackMutation(mid)
  try {
    const r = await api.itinerary.update(tripId, item.id, { expected_revision: item.revision, ...placement,
      ...(overrideReason ? { override_reason: overrideReason } : {}) }, mid)
    if (r.item) store().replaceItem(r.item)
    reportWarnings(r, overrideReason ? 'moved with override' : 'moved')
    return true
  } catch (e) {
    rollback()
    const reasons = blockedReasons(e)
    if (reasons) {
      const title = store().idx?.activity.get(item.activity_id)?.title ?? 'This item'
      store().setOverride({
        title: `Moving ${title} conflicts with a hard rule`,
        reasons,
        onConfirm: async (reason) => {
          const latest = store().snap?.items.find((i) => i.id === item.id) ?? item
          await moveItem(latest, placement, reason)
        },
      })
      return false
    }
    handleError(e, async () => {
      await store().reloadSnapshot()
      const latest = store().snap?.items.find((i) => i.id === item.id)
      if (latest) await moveItem(latest, placement, overrideReason)
    })
    return false
  }
}

export async function updateItem(item: Item, patch: Record<string, unknown>, success?: string): Promise<boolean> {
  const tripId = store().tripId!
  const rollback = store().optimistic((s) => ({ ...s, items: s.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) }))
  try {
    const r = await api.itinerary.update(tripId, item.id, { expected_revision: item.revision, ...patch })
    if (r.item) store().replaceItem(r.item)
    if (success) toast.success(success)
    return true
  } catch (e) {
    rollback()
    const reasons = blockedReasons(e)
    if (reasons) {
      store().setOverride({
        title: 'This change conflicts with a hard rule',
        reasons,
        onConfirm: async (reason) => {
          const latest = store().snap?.items.find((i) => i.id === item.id) ?? item
          await updateItem(latest, { ...patch, override_reason: reason }, success)
        },
      })
      return false
    }
    handleError(e, async () => {
      await store().reloadSnapshot()
      const latest = store().snap?.items.find((i) => i.id === item.id)
      if (latest) await updateItem(latest, patch, success)
    })
    return false
  }
}

export async function removeItem(item: Item) {
  const tripId = store().tripId!
  const rollback = store().optimistic((s) => ({ ...s, items: s.items.filter((i) => i.id !== item.id) }))
  try {
    await api.itinerary.remove(tripId, item.id, item.revision)
    toast.success('Removed from the itinerary', { description: 'You can undo this from History.' })
  } catch (e) {
    rollback()
    handleError(e)
  }
}
