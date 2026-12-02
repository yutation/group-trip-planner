import { http, newMutationId } from './client'
import type * as T from './types'

const t = (tripId: string) => `/api/trips/${encodeURIComponent(tripId)}`

export const auth = {
  session: () => http.get<{ user: T.User }>('/api/auth/session', { quiet401: true }),
  login: (username: string, password: string) => http.post<{ user: T.User }>('/api/auth/login', { username, password }),
  logout: () => http.post<void>('/api/auth/logout'),
  changePassword: (current_password: string, new_password: string) =>
    http.post<void>('/api/auth/password', { current_password, new_password }),
}

export const invites = {
  preview: (token: string) => http.get<T.InvitePreview>(`/api/invites/${encodeURIComponent(token)}`),
  redeem: (token: string, account?: { username: string; display_name: string; password: string }) =>
    http.post<{ user: T.User; trip_id: string }>('/api/invites/redeem', { token, account: account ?? null }),
  list: (tripId: string) => http.get<T.Invite[]>(`${t(tripId)}/invites`),
  create: (tripId: string, body: { role: 'editor' | 'viewer'; label?: string; expires_in_days?: number; max_uses?: number }) =>
    http.post<T.InviteCreated>(`${t(tripId)}/invites`, body),
  revoke: (tripId: string, id: string) => http.del<void>(`${t(tripId)}/invites/${id}`),
}

export const trips = {
  list: () => http.get<T.TripSummary[]>('/api/trips'),
  create: (body: T.TripCreate) => http.post<T.Trip>('/api/trips', body),
  importJson: (data: unknown, name?: string) =>
    http.post<T.Trip>(`/api/trips/import${name ? `?name=${encodeURIComponent(name)}` : ''}`, data),
  snapshot: (tripId: string, signal?: AbortSignal) => http.get<T.Snapshot>(`${t(tripId)}/snapshot`, { signal }),
  update: (tripId: string, body: Record<string, unknown>) => http.patch<T.Trip>(t(tripId), body),
  remove: (tripId: string, confirm_name: string) => http.del<void>(t(tripId), { confirm_name }),
  clone: (tripId: string, body: { name: string; start_date?: string | null; include_activities: boolean; include_itinerary: boolean }) =>
    http.post<T.Trip>(`${t(tripId)}/clone`, body),
  exportUrl: (tripId: string) => `${t(tripId)}/export`,
  csvUrl: (tripId: string) => `${t(tripId)}/export/activities.csv`,
  members: (tripId: string) => http.get<T.Member[]>(`${t(tripId)}/members`),
  setRole: (tripId: string, userId: string, role: string) => http.patch<T.Member>(`${t(tripId)}/members/${userId}`, { role }),
  removeMember: (tripId: string, userId: string) => http.del<void>(`${t(tripId)}/members/${userId}`),
  changes: (tripId: string, params: { limit?: number; since_revision?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.limit) q.set('limit', String(params.limit))
    if (params.since_revision !== undefined) q.set('since_revision', String(params.since_revision))
    return http.get<T.Change[]>(`${t(tripId)}/changes?${q}`)
  },
  undo: (tripId: string, changeId: number) => http.post<T.Change>(`${t(tripId)}/changes/${changeId}/undo`, {}, { mutationId: newMutationId() }),
}

export const activities = {
  create: (tripId: string, body: Partial<T.ActivityCreate> & { title: string }) =>
    http.post<T.Activity>(`${t(tripId)}/activities`, body, { mutationId: newMutationId() }),
  update: (tripId: string, id: string, body: Partial<T.ActivityUpdate> & { expected_revision: number }) =>
    http.patch<T.Activity>(`${t(tripId)}/activities/${id}`, body),
  remove: (tripId: string, id: string, expected_revision: number) =>
    http.del<void>(`${t(tripId)}/activities/${id}?expected_revision=${expected_revision}`),
  replaceHours: (tripId: string, id: string, body: { expected_revision: number; hours_policy: string; rules: T.HoursRuleIn[] }) =>
    http.put<T.Activity>(`${t(tripId)}/activities/${id}/hours`, body),
  vote: (tripId: string, id: string, body: { vote?: 'like' | 'neutral' | 'skip'; favorite?: boolean; note?: string }) =>
    http.put<T.Activity>(`${t(tripId)}/activities/${id}/vote`, body),
  slotFit: (tripId: string, id: string) => http.get<T.SlotFit[]>(`${t(tripId)}/activities/${id}/slot-fit`),
}

export const places = {
  create: (tripId: string, body: Partial<T.PlaceIn> & { name: string }) => http.post<T.Place>(`${t(tripId)}/places`, body),
  update: (tripId: string, id: string, body: Record<string, unknown>) => http.patch<T.Place>(`${t(tripId)}/places/${id}`, body),
  geocode: (q: string) => http.get<{ results: { name: string; lat: number; lon: number; source: string }[] }>(`/api/geocode?q=${encodeURIComponent(q)}`),
}

export const tags = {
  create: (tripId: string, body: { dimension: string; value: string; label?: string; color?: string }) =>
    http.post<T.Tag>(`${t(tripId)}/tags`, body),
  update: (tripId: string, id: string, body: { label?: string; color?: string }) => http.patch<T.Tag>(`${t(tripId)}/tags/${id}`, body),
  remove: (tripId: string, id: string) => http.del<void>(`${t(tripId)}/tags/${id}`),
}

export const comments = {
  list: (tripId: string, params: { activity_id?: string; itinerary_item_id?: string }) => {
    const q = new URLSearchParams(params as Record<string, string>)
    return http.get<T.Comment[]>(`${t(tripId)}/comments?${q}`)
  },
  create: (tripId: string, body: { activity_id?: string; itinerary_item_id?: string; body: string }) =>
    http.post<T.Comment>(`${t(tripId)}/comments`, body, { mutationId: newMutationId() }),
  update: (tripId: string, id: string, body: string) => http.patch<T.Comment>(`${t(tripId)}/comments/${id}`, { body }),
  remove: (tripId: string, id: string) => http.del<void>(`${t(tripId)}/comments/${id}`),
}

export const slots = {
  create: (tripId: string, body: T.SlotCreate) => http.post<T.Slot>(`${t(tripId)}/slots`, body),
  update: (tripId: string, id: string, body: Partial<T.SlotUpdate> & { expected_revision: number }) =>
    http.patch<T.Slot>(`${t(tripId)}/slots/${id}`, body),
  remove: (tripId: string, id: string) => http.del<void>(`${t(tripId)}/slots/${id}`),
  setWeather: (tripId: string, id: string, body: { expected_revision: number; condition: T.WeatherCondition | null; note?: string }) =>
    http.put<T.Slot>(`${t(tripId)}/slots/${id}/weather`, body),
  recommendations: (tripId: string, id: string, signal?: AbortSignal) =>
    http.get<T.Recommendations>(`${t(tripId)}/slots/${id}/recommendations`, { signal }),
}

export const constraints = {
  kinds: (tripId: string) => http.get<T.ConstraintKind[]>(`${t(tripId)}/constraint-kinds`),
  create: (tripId: string, body: T.ConstraintCreate) => http.post<T.Constraint>(`${t(tripId)}/constraints`, body),
  update: (tripId: string, id: string, body: Partial<T.ConstraintUpdate> & { expected_revision: number }) =>
    http.patch<T.Constraint>(`${t(tripId)}/constraints/${id}`, body),
  remove: (tripId: string, id: string) => http.del<void>(`${t(tripId)}/constraints/${id}`),
}

export const itinerary = {
  create: (tripId: string, body: Partial<T.ItemCreate> & { activity_id: string }, mutationId = newMutationId()) =>
    http.post<T.ItemMutation>(`${t(tripId)}/itinerary`, body, { mutationId }),
  update: (tripId: string, id: string, body: Partial<T.ItemUpdate> & { expected_revision: number }, mutationId = newMutationId()) =>
    http.patch<T.ItemMutation>(`${t(tripId)}/itinerary/${id}`, body, { mutationId }),
  remove: (tripId: string, id: string, expected_revision: number) =>
    http.del<T.ItemMutation>(`${t(tripId)}/itinerary/${id}?expected_revision=${expected_revision}`, undefined, { mutationId: newMutationId() }),
  duplicate: (tripId: string, id: string) =>
    http.post<T.ItemMutation>(`${t(tripId)}/itinerary/${id}/duplicate`, {}, { mutationId: newMutationId() }),
  validate: (tripId: string, body: { activity_id: string; item_id?: string; slot_id?: string | null; local_date?: string; start_time?: string; end_time?: string }) =>
    http.post<T.Evaluation>(`${t(tripId)}/itinerary/validate`, body),
  evaluation: (tripId: string, signal?: AbortSignal) => http.get<T.ItemEvaluation[]>(`${t(tripId)}/itinerary/evaluation`, { signal }),
}

export const scratch = {
  create: (tripId: string, body: { activity_id?: string | null; title?: string; date: string; start_time: string; end_time: string; notes?: string }) =>
    http.post<T.Scratch>(`${t(tripId)}/scratch`, body, { mutationId: newMutationId() }),
  update: (tripId: string, id: string, body: { expected_revision: number; activity_id?: string | null; title?: string; date?: string; start_time?: string; end_time?: string; notes?: string }) =>
    http.patch<T.Scratch>(`${t(tripId)}/scratch/${id}`, body),
  remove: (tripId: string, id: string) => http.del<void>(`${t(tripId)}/scratch/${id}`),
  promote: (tripId: string, id: string, body: { keep?: boolean; override_reason?: string }) =>
    http.post<T.ScratchPromoteOut>(`${t(tripId)}/scratch/${id}/promote`, body, { mutationId: newMutationId() }),
}

export const weather = {
  get: (tripId: string, signal?: AbortSignal) => http.get<T.WeatherSummary>(`${t(tripId)}/weather`, { signal }),
  refresh: (tripId: string, force = false) => http.post<T.WeatherRefreshResult>(`${t(tripId)}/weather/refresh?force=${force}`),
}
