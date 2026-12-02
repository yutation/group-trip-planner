/** Fetch wrapper: same-origin cookies, CSRF header, mutation IDs and consistent errors. */

export type ApiErrorDetails = Record<string, unknown> | unknown[] | null

export class ApiError extends Error {
  status: number
  code: string
  details: ApiErrorDetails

  constructor(status: number, code: string, message: string, details: ApiErrorDetails = null) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

function readCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

/** UUID v4 that also works on plain-HTTP origins, where crypto.randomUUID is unavailable. */
export function newMutationId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

type Listener = () => void
const unauthenticatedListeners = new Set<Listener>()
export function onUnauthenticated(fn: Listener): () => void {
  unauthenticatedListeners.add(fn)
  return () => unauthenticatedListeners.delete(fn)
}

export interface RequestOptions {
  mutationId?: string
  signal?: AbortSignal
  /** Don't fire the global "logged out" handler on 401 (used by the session probe). */
  quiet401?: boolean
}

export async function request<T>(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') {
    const csrf = readCookie('tp_csrf')
    if (csrf) headers['X-CSRF-Token'] = csrf
  }
  if (opts.mutationId) headers['X-Mutation-Id'] = opts.mutationId

  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal: opts.signal,
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'network_error', "Can't reach the server. Check your connection; nothing was saved.")
  }

  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  if (!res.ok) {
    const err = (data as { error?: { code: string; message: string; details: ApiErrorDetails } } | null)?.error
    if (res.status === 401 && !opts.quiet401) unauthenticatedListeners.forEach((fn) => fn())
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new ApiError(res.status, err?.code ?? 'server_unavailable',
        err?.message ?? 'The planner server is not running right now. Try again later.')
    }
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? `Request failed (${res.status})`, err?.details ?? null)
  }
  return data as T
}

export const http = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('POST', path, body ?? {}, opts),
  patch: <T>(path: string, body: unknown, opts?: RequestOptions) => request<T>('PATCH', path, body, opts),
  put: <T>(path: string, body: unknown, opts?: RequestOptions) => request<T>('PUT', path, body, opts),
  del: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>('DELETE', path, body, opts),
}
