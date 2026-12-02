import type { components } from './schema'

type Schemas = components['schemas']

export type User = Schemas['UserOut']
export type Snapshot = Schemas['SnapshotOut']
export type Trip = Schemas['TripOut']
export type TripSummary = Schemas['TripSummary']
export type Member = Schemas['MemberOut']
export type Tag = Schemas['TagOut']
export type Place = Schemas['PlaceOut']
export type Activity = Schemas['ActivityOut']
export type HoursRule = Schemas['HoursRuleOut']
export type HoursRuleIn = Schemas['HoursRuleIn']
export type Slot = Schemas['SlotOut']
export type Constraint = Schemas['ConstraintOut']
export type Item = Schemas['ItemOut']
export type Reason = Schemas['ReasonOut']
export type Evaluation = Schemas['EvaluationOut']
export type ItemMutation = Schemas['ItemMutationOut']
export type ItemEvaluation = Schemas['ItemEvaluationOut']
export type Recommendations = Schemas['RecommendationsOut']
export type Comment = Schemas['CommentOut']
export type Change = Schemas['ChangeOut']
export type Invite = Schemas['InviteOut']
export type InviteCreated = Schemas['InviteCreated']
export type InvitePreview = Schemas['InvitePreview']
export type TripCreate = Schemas['TripCreate']
export type TripSettings = Schemas['TripSettings']
export type ActivityCreate = Schemas['ActivityCreate']
export type ActivityUpdate = Schemas['ActivityUpdate']
export type SlotCreate = Schemas['SlotCreate']
export type SlotUpdate = Schemas['SlotUpdate']
export type ConstraintCreate = Schemas['ConstraintCreate']
export type ConstraintUpdate = Schemas['ConstraintUpdate']
export type ItemCreate = Schemas['ItemCreate']
export type ItemUpdate = Schemas['ItemUpdate']
export type PlaceIn = Schemas['PlaceIn']
export type Scratch = Schemas['ScratchOut']
export type ScratchPromoteOut = Schemas['ScratchPromoteOut']

export type WeatherCondition = 'clear' | 'cloudy' | 'dry' | 'light_rain' | 'rain' | 'snow' | 'unknown'

export interface Forecast {
  condition: WeatherCondition
  precip_prob_max: number | null
  precip_sum?: number
  temp_min: number | null
  temp_max: number | null
  wind_max: number | null
  source: string
  source_url: string
  fetched_at: string
  stale: boolean
  location: string
}

export interface SlotWeather {
  slot_id: string
  effective: WeatherCondition
  effective_source: 'override' | 'forecast' | 'none'
  override: { condition: WeatherCondition; note: string; by: string | null; at: string | null } | null
  forecast: Forecast | null
}

export interface WeatherSummary {
  provider: { name: string; label: string; url: string } | null
  last_error: string | null
  slots: SlotWeather[]
  fetched_at: string | null
}

export interface WeatherRefreshResult {
  provider: string | null
  fetched: number
  skipped: number
  errors: string[]
}

export type SlotFit = Evaluation & { slot_id: string }

export interface ConstraintKind {
  kind: string
  description: string
}

export interface PresenceUser {
  user_id: string
  display_name: string
  viewing: string | null
  editing: string | null
  connections: number
}

export interface ChangeEvent {
  type: 'change'
  trip_id: string
  trip_revision: number
  mutation_id: string | null
  actor: { id: string; display_name: string }
  entities: { type: string; id: string; action: string; summary: string }[]
  at: string
}

export type SocketMessage =
  | { type: 'hello'; trip_id: string; trip_revision: number; role: string; user: { id: string; display_name: string } }
  | ChangeEvent
  | { type: 'presence'; trip_id: string; users: PresenceUser[] }
  | { type: 'weather'; trip_id: string; at: string }
  | { type: 'comment'; trip_id: string; activity_id: string | null; itinerary_item_id: string | null; comment_id: string }
  | { type: 'pong' }
