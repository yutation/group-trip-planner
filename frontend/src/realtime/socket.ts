import type { SocketMessage } from '@/api/types'

export type ConnStatus = 'connecting' | 'online' | 'reconnecting' | 'offline'

interface Handlers {
  onMessage: (msg: SocketMessage) => void
  onStatus: (status: ConnStatus) => void
  /** Called after a reconnect (not the first connect) so the app can re-fetch authoritative state. */
  onResync: () => void
  /** Server refused the subscription; don't retry. */
  onFatal: (reason: 'auth' | 'access') => void
}

/** One WebSocket per trip with exponential backoff, heartbeats and presence. */
export class TripSocket {
  private ws: WebSocket | null = null
  private attempts = 0
  private everOpened = false
  private closed = false
  private retryTimer: number | undefined
  private pingTimer: number | undefined
  private presence: { viewing: string | null; editing: string | null } = { viewing: null, editing: null }
  private readonly tripId: string
  private readonly h: Handlers

  constructor(tripId: string, handlers: Handlers) {
    this.tripId = tripId
    this.h = handlers
  }

  connect() {
    if (this.closed) return
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    this.h.onStatus(this.everOpened ? 'reconnecting' : 'connecting')
    const ws = new WebSocket(`${proto}://${location.host}/ws/trips/${encodeURIComponent(this.tripId)}`)
    this.ws = ws
    ws.onopen = () => {
      const isReconnect = this.everOpened
      this.attempts = 0
      this.everOpened = true
      this.h.onStatus('online')
      this.sendPresenceNow()
      window.clearInterval(this.pingTimer)
      this.pingTimer = window.setInterval(() => this.send({ type: 'ping' }), 25_000)
      if (isReconnect) this.h.onResync()
    }
    ws.onmessage = (e) => {
      try {
        this.h.onMessage(JSON.parse(e.data) as SocketMessage)
      } catch {
        /* ignore malformed */
      }
    }
    ws.onclose = (e) => {
      window.clearInterval(this.pingTimer)
      if (this.closed) return
      if (e.code === 4401) return this.h.onFatal('auth')
      if (e.code === 4403 || e.code === 4404) return this.h.onFatal('access')
      this.h.onStatus(this.attempts > 2 ? 'offline' : 'reconnecting')
      const delay = Math.min(30_000, 1000 * 2 ** this.attempts) * (0.75 + Math.random() * 0.5)
      this.attempts += 1
      this.retryTimer = window.setTimeout(() => this.connect(), delay)
    }
  }

  /** Retry right away (e.g. when the browser comes back online). */
  kick() {
    if (this.closed || this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) return
    window.clearTimeout(this.retryTimer)
    this.attempts = 0
    this.connect()
  }

  setPresence(viewing: string | null, editing: string | null = null) {
    this.presence = { viewing, editing }
    this.sendPresenceNow()
  }

  private sendPresenceNow() {
    this.send({ type: 'presence', ...this.presence })
  }

  private send(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }

  close() {
    this.closed = true
    window.clearTimeout(this.retryTimer)
    window.clearInterval(this.pingTimer)
    this.ws?.close(1000)
    this.ws = null
  }
}
