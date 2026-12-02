import { useEffect, useState } from 'react'
import * as api from '@/api/endpoints'
import type { Comment, Recommendations, SlotFit } from '@/api/types'
import { useTrip } from '@/store/trip'

interface Async<T> {
  data: T | null
  loading: boolean
  error: string | null
}

/** Fetch something that depends on trip data; refetches whenever the trip changes. */
function useTripQuery<T>(key: string | null, fetcher: (tripId: string, signal: AbortSignal) => Promise<T>, extraVersion = 0): Async<T> {
  const tripId = useTrip((s) => s.tripId)
  const version = useTrip((s) => s.dataVersion)
  const [state, setState] = useState<Async<T>>({ data: null, loading: false, error: null })
  useEffect(() => {
    if (!key || !tripId) {
      setState({ data: null, loading: false, error: null })
      return
    }
    const ctrl = new AbortController()
    setState((s) => ({ ...s, loading: true }))
    fetcher(tripId, ctrl.signal)
      .then((data) => setState({ data, loading: false, error: null }))
      .catch((e) => {
        if (e.name !== 'AbortError') setState((s) => ({ ...s, loading: false, error: e.message ?? 'Failed to load' }))
      })
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tripId, version, extraVersion])
  return state
}

export function useRecommendations(slotId: string | null) {
  return useTripQuery<Recommendations>(slotId, (tripId, signal) => api.slots.recommendations(tripId, slotId!, signal))
}

export function useSlotFit(activityId: string | null) {
  return useTripQuery<SlotFit[]>(activityId ? `fit:${activityId}` : null, (tripId) => api.activities.slotFit(tripId, activityId!))
}

export function useComments(target: { activity_id?: string; itinerary_item_id?: string } | null) {
  const cv = useTrip((s) => s.commentsVersion)
  const key = target ? `c:${target.activity_id ?? ''}:${target.itinerary_item_id ?? ''}` : null
  return useTripQuery<Comment[]>(key, (tripId) => api.comments.list(tripId, target!), cv)
}

/** Selected slot from the store, if the selection is a slot. */
export function useSelectedSlotId(): string | null {
  return useTrip((s) => (s.selection?.kind === 'slot' ? s.selection.id : null))
}
