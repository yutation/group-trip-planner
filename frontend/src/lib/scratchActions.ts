/** Scratchpad edits: optimistic, revision-checked, with conflict and override handling. */
import { toast } from 'sonner'
import { ApiError } from '@/api/client'
import * as api from '@/api/endpoints'
import type { Reason, Scratch } from '@/api/types'
import { useTrip } from '@/store/trip'
import { handleError } from './actions'

const store = () => useTrip.getState()

export function scratchLabel(x: Scratch): string {
  return (x.activity_id && store().idx?.activity.get(x.activity_id)?.title) || x.title || 'Draft'
}

export async function createScratch(body: { activity_id?: string | null; title?: string; date: string; start_time: string; end_time: string; notes?: string }) {
  try {
    const x = await api.scratch.create(store().tripId!, body)
    const snap = store().snap
    if (snap) store().optimistic((s) => ({ ...s, scratch: [...(s.scratch ?? []).filter((y) => y.id !== x.id), x] }))
    store().select({ kind: 'scratch', id: x.id })
    return x
  } catch (e) {
    handleError(e)
    return undefined
  }
}

export async function updateScratch(x: Scratch, patch: Partial<Pick<Scratch, 'activity_id' | 'title' | 'date' | 'start_time' | 'end_time' | 'notes'>>): Promise<boolean> {
  const rollback = store().optimistic((s) => ({ ...s, scratch: (s.scratch ?? []).map((y) => (y.id === x.id ? { ...y, ...patch } : y)) }))
  try {
    const out = await api.scratch.update(store().tripId!, x.id, { expected_revision: x.revision, ...patch })
    store().optimistic((s) => ({ ...s, scratch: (s.scratch ?? []).map((y) => (y.id === out.id ? out : y)) }))
    return true
  } catch (e) {
    rollback()
    handleError(e, async () => {
      await store().reloadSnapshot()
      const latest = store().snap?.scratch?.find((y) => y.id === x.id)
      if (latest) await updateScratch(latest, patch)
    })
    return false
  }
}

export async function deleteScratch(x: Scratch) {
  const rollback = store().optimistic((s) => ({ ...s, scratch: (s.scratch ?? []).filter((y) => y.id !== x.id) }))
  if (store().selection?.id === x.id) store().select(null)
  try {
    await api.scratch.remove(store().tripId!, x.id)
    toast.success(`Removed draft “${scratchLabel(x)}”`, {
      action: { label: 'Undo', onClick: () => void createScratch({ activity_id: x.activity_id, title: x.title, date: x.date,
        start_time: x.start_time.slice(0, 5), end_time: x.end_time.slice(0, 5), notes: x.notes }) },
    })
  } catch (e) {
    rollback()
    handleError(e)
  }
}

export async function duplicateScratch(x: Scratch) {
  await createScratch({ activity_id: x.activity_id, title: x.title, date: x.date, start_time: x.start_time.slice(0, 5),
    end_time: x.end_time.slice(0, 5), notes: x.notes })
}

/** Copy a draft into the real itinerary. Hard-rule conflicts open the override dialog. */
export async function promoteScratch(x: Scratch, keep = false, overrideReason?: string): Promise<boolean> {
  try {
    const r = await api.scratch.promote(store().tripId!, x.id, { keep, ...(overrideReason ? { override_reason: overrideReason } : {}) })
    await store().reloadSnapshot()
    const warns = r.evaluation?.reasons.filter((w) => w.severity === 'warn') ?? []
    const msg = `${scratchLabel(x)} added to the itinerary${r.activity_created ? ' (as a new idea)' : ''}`
    if (warns.length) toast.warning(msg, { description: warns.slice(0, 2).map((w) => w.message).join(' ') })
    else toast.success(msg)
    if (r.item) store().select({ kind: 'item', id: r.item.id })
    return true
  } catch (e) {
    if (e instanceof ApiError && e.code === 'placement_blocked') {
      const reasons = ((e.details as { reasons?: Reason[] } | null)?.reasons ?? []) as Reason[]
      store().setOverride({
        title: `${scratchLabel(x)} conflicts with a hard rule`,
        reasons,
        onConfirm: async (reason) => {
          await promoteScratch(x, keep, reason)
        },
      })
      return false
    }
    handleError(e)
    return false
  }
}
