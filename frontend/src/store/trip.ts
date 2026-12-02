/**
 * Trip workspace state. The server snapshot is the source of truth; this store is a cache plus
 * short-lived optimistic edits that are rolled back if the server rejects them.
 */
import { create } from 'zustand'
import { ApiError } from '@/api/client'
import * as api from '@/api/endpoints'
import type { Item, ItemEvaluation, PresenceUser, Reason, Snapshot, SocketMessage, WeatherSummary } from '@/api/types'
import { buildIndex, type Index } from '@/lib/utils'
import { TripSocket, type ConnStatus } from '@/realtime/socket'

export type Selection = { kind: 'activity' | 'item' | 'slot' | 'scratch'; id: string }

export interface FeedEntry {
  key: string
  at: string
  actor: string
  summary: string
  mine: boolean
}

export interface ConflictDialog {
  title: string
  message: string
  /** Latest server copy, shown so the user can compare. */
  current?: unknown
  /** Re-run the user's change against the latest revision. */
  reapply?: () => Promise<void>
}

export interface OverrideDialog {
  title: string
  reasons: Reason[]
  onConfirm: (reason: string) => Promise<void>
}

interface State {
  tripId: string | null
  snap: Snapshot | null
  idx: Index | null
  loadState: 'idle' | 'loading' | 'ready' | 'error'
  loadError: string | null
  accessLost: boolean
  conn: ConnStatus
  presence: PresenceUser[]
  evaluations: Record<string, ItemEvaluation>
  newWarnings: Record<string, true>
  weather: WeatherSummary | null
  feed: FeedEntry[]
  unread: number
  commentsVersion: number
  dataVersion: number
  selection: Selection | null
  conflict: ConflictDialog | null
  override: OverrideDialog | null
  pendingMutations: Set<string>

  open: (tripId: string) => void
  close: () => void
  reloadSnapshot: () => Promise<void>
  reloadEvaluations: () => Promise<void>
  reloadWeather: () => Promise<void>
  select: (sel: Selection | null) => void
  replaceItem: (item: Item) => void
  removeItemLocal: (id: string) => void
  optimistic: (fn: (s: Snapshot) => Snapshot) => () => void
  setConflict: (c: ConflictDialog | null) => void
  setOverride: (o: OverrideDialog | null) => void
  markRead: () => void
  trackMutation: (id: string) => void
}

let socket: TripSocket | null = null
let snapTimer: number | undefined
let evalTimer: number | undefined
let snapAbort: AbortController | null = null

function setSnap(snap: Snapshot) {
  useTrip.setState({ snap, idx: buildIndex(snap), loadState: 'ready', loadError: null, dataVersion: useTrip.getState().dataVersion + 1 })
}

function scheduleSnapshot(delay = 150) {
  window.clearTimeout(snapTimer)
  snapTimer = window.setTimeout(() => void useTrip.getState().reloadSnapshot(), delay)
}

function scheduleEvaluations(delay = 500) {
  window.clearTimeout(evalTimer)
  evalTimer = window.setTimeout(() => void useTrip.getState().reloadEvaluations(), delay)
}

function handleMessage(msg: SocketMessage) {
  const s = useTrip.getState()
  if (!s.tripId) return
  switch (msg.type) {
    case 'hello':
      if (s.snap && msg.trip_revision !== s.snap.trip_revision) scheduleSnapshot(0)
      break
    case 'change': {
      const mine = msg.actor.id === s.snap?.me.id
      const entries: FeedEntry[] = msg.entities.map((e, n) => ({
        key: `${msg.trip_revision}-${n}`,
        at: msg.at,
        actor: msg.actor.display_name,
        summary: e.summary,
        mine,
      }))
      useTrip.setState({ feed: [...entries, ...s.feed].slice(0, 100), unread: mine ? s.unread : s.unread + entries.length })
      if (!s.snap || msg.trip_revision > s.snap.trip_revision) scheduleSnapshot()
      break
    }
    case 'presence':
      useTrip.setState({ presence: msg.users })
      break
    case 'weather':
      void s.reloadWeather()
      scheduleEvaluations(200)
      useTrip.setState({ dataVersion: s.dataVersion + 1 })
      break
    case 'comment':
      useTrip.setState({ commentsVersion: s.commentsVersion + 1 })
      break
    default:
      break
  }
}

export const useTrip = create<State>((set, get) => ({
  tripId: null,
  snap: null,
  idx: null,
  loadState: 'idle',
  loadError: null,
  accessLost: false,
  conn: 'connecting',
  presence: [],
  evaluations: {},
  newWarnings: {},
  weather: null,
  feed: [],
  unread: 0,
  commentsVersion: 0,
  dataVersion: 0,
  selection: null,
  conflict: null,
  override: null,
  pendingMutations: new Set(),

  open: (tripId) => {
    if (get().tripId === tripId) return
    get().close()
    set({ tripId, snap: null, idx: null, loadState: 'loading', loadError: null, accessLost: false, evaluations: {},
          newWarnings: {}, weather: null, feed: [], unread: 0, selection: null, presence: [] })
    void get().reloadSnapshot().then(async () => {
      void get().reloadEvaluations()
      await get().reloadWeather()
      // Fetch a forecast if there is none or it's over an hour old (the server's cache prevents duplicate calls).
      const w = get().weather
      const stale = !w?.fetched_at || Date.now() - new Date(w.fetched_at).getTime() > 60 * 60 * 1000
      if (w?.provider && stale && get().tripId === tripId) {
        try {
          const r = await api.weather.refresh(tripId, false)
          if (r.fetched) {
            await get().reloadWeather()
            void get().reloadEvaluations()
            set({ dataVersion: get().dataVersion + 1 })
          }
        } catch {
          /* forecasts are optional */
        }
      }
    })
    void api.trips.changes(tripId, { limit: 30 }).then((changes) => {
      const me = get().snap?.me.id
      set({ feed: changes.map((c) => ({ key: `c${c.id}`, at: c.created_at, actor: c.actor?.display_name ?? 'Someone',
                                        summary: c.summary, mine: c.actor?.id === me })) })
    }).catch(() => undefined)
    socket = new TripSocket(tripId, {
      onMessage: handleMessage,
      onStatus: (conn) => set({ conn }),
      onResync: () => {
        scheduleSnapshot(0)
        scheduleEvaluations(300)
        void get().reloadWeather()
      },
      onFatal: (reason) => set({ accessLost: true, conn: 'offline', loadError: reason === 'auth' ? 'Your session ended. Log in again.' : 'You no longer have access to this trip.' }),
    })
    socket.connect()
  },

  close: () => {
    socket?.close()
    socket = null
    snapAbort?.abort()
    window.clearTimeout(snapTimer)
    window.clearTimeout(evalTimer)
    set({ tripId: null })
  },

  reloadSnapshot: async () => {
    const tripId = get().tripId
    if (!tripId) return
    snapAbort?.abort()
    snapAbort = new AbortController()
    try {
      const snap = await api.trips.snapshot(tripId, snapAbort.signal)
      if (get().tripId !== tripId) return
      setSnap(snap)
      scheduleEvaluations()
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
      if (!get().snap) {
        set({ loadState: 'error', loadError: e instanceof ApiError ? e.message : 'Could not load the trip.' })
      }
    }
  },

  reloadEvaluations: async () => {
    const tripId = get().tripId
    if (!tripId) return
    try {
      const list = await api.itinerary.evaluation(tripId)
      const prev = get().evaluations
      const next: Record<string, ItemEvaluation> = {}
      const fresh = { ...get().newWarnings }
      for (const e of list) {
        next[e.item_id] = e
        const before = prev[e.item_id]
        if (before) {
          const old = new Set(before.reasons.map((r) => r.code))
          if (e.reasons.some((r) => !old.has(r.code))) fresh[e.item_id] = true
        }
      }
      set({ evaluations: next, newWarnings: fresh })
    } catch {
      /* keep the last known evaluation */
    }
  },

  reloadWeather: async () => {
    const tripId = get().tripId
    if (!tripId) return
    try {
      set({ weather: await api.weather.get(tripId) })
    } catch {
      /* weather is optional */
    }
  },

  select: (selection) => {
    const nw = { ...get().newWarnings }
    if (selection?.kind === 'item') delete nw[selection.id]
    set({ selection, newWarnings: nw })
    socket?.setPresence(selection ? `${selection.kind}:${selection.id}` : null)
  },

  replaceItem: (item) => {
    const snap = get().snap
    if (!snap) return
    const exists = snap.items.some((i) => i.id === item.id)
    setSnap({ ...snap, items: exists ? snap.items.map((i) => (i.id === item.id ? item : i)) : [...snap.items, item] })
  },

  removeItemLocal: (id) => {
    const snap = get().snap
    if (snap) setSnap({ ...snap, items: snap.items.filter((i) => i.id !== id) })
  },

  optimistic: (fn) => {
    const before = get().snap
    if (before) setSnap(fn(before))
    return () => {
      if (before) setSnap(before)
      scheduleSnapshot(0)
    }
  },

  setConflict: (conflict) => set({ conflict }),
  setOverride: (override) => set({ override }),
  markRead: () => set({ unread: 0 }),
  trackMutation: (id) => {
    const p = new Set(get().pendingMutations)
    p.add(id)
    set({ pendingMutations: p })
  },
}))

// Reconnect promptly when the browser regains connectivity.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => socket?.kick())
}
