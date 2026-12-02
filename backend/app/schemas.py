"""Pydantic request/response models. Field limits here are the API's input validation."""
import datetime as dt
from datetime import date, datetime, time
from typing import Annotated, Literal
from zoneinfo import available_timezones

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator

from .engine.types import DEFAULT_WEIGHTS, WEATHER_CONDITIONS

Role = Literal["owner", "editor", "viewer"]
Priority = Literal["must_do", "preferred", "optional"]
ActivityStatus = Literal["candidate", "planned", "locked", "completed", "skipped"]
ItemStatus = Literal["planned", "completed", "skipped"]
Vote = Literal["like", "neutral", "skip"]
Verification = Literal["verified", "needs_verification", "user_assumption", "unknown"]
Provenance = Literal["manual", "derived", "user_assumption", "verified_source"]
HoursPolicy = Literal["scheduled", "not_applicable", "unknown"]
WeatherCondition = Literal["clear", "cloudy", "dry", "light_rain", "rain", "snow", "unknown"]
assert set(WEATHER_CONDITIONS) == set(WeatherCondition.__args__)

Str40 = Annotated[str, Field(max_length=40)]
Str80 = Annotated[str, Field(max_length=80)]
Str200 = Annotated[str, Field(max_length=200)]
Str300 = Annotated[str, Field(max_length=300)]
Text = Annotated[str, Field(max_length=5000)]
Name = Annotated[str, Field(min_length=1, max_length=200)]

_TIMEZONES = available_timezones()


class Model(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Link(In):
    label: Str80 = ""
    url: HttpUrl

    def as_json(self) -> dict:
        return {"label": self.label, "url": str(self.url)}


# ---------- auth / users ----------

class UserOut(Model):
    id: str
    username: str
    display_name: str


class LoginIn(In):
    username: Annotated[str, Field(min_length=1, max_length=40)]
    password: Annotated[str, Field(min_length=1, max_length=200)]


class SessionOut(BaseModel):
    user: UserOut


class AccountIn(In):
    username: Annotated[str, Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")]
    display_name: Annotated[str, Field(min_length=1, max_length=60)]
    password: Annotated[str, Field(min_length=8, max_length=200)]


class PasswordChangeIn(In):
    current_password: Annotated[str, Field(min_length=1, max_length=200)]
    new_password: Annotated[str, Field(min_length=8, max_length=200)]


class InviteCreate(In):
    role: Literal["editor", "viewer"] = "editor"
    label: Str80 = ""
    expires_in_days: Annotated[int, Field(ge=1, le=60)] = 7
    max_uses: Annotated[int, Field(ge=1, le=50)] = 5


class InviteOut(Model):
    id: str
    label: str
    role: str
    expires_at: datetime
    max_uses: int
    used_count: int
    revoked_at: datetime | None
    created_at: datetime


class InviteCreated(InviteOut):
    token: str
    url: str


class InvitePreview(BaseModel):
    trip_name: str
    trip_dates: str
    role: str
    valid: bool
    reason: str | None = None


class RedeemOut(BaseModel):
    user: UserOut
    trip_id: str


class InviteRedeem(In):
    token: Annotated[str, Field(min_length=10, max_length=200)]
    account: AccountIn | None = None  # required when not already logged in


class MemberOut(BaseModel):
    user: UserOut
    role: str
    joined_at: datetime


class MemberUpdate(In):
    role: Role


# ---------- trips ----------

class DayEdge(In):
    """Arrival or departure: the time may be a placeholder until known."""

    date: dt.date | None = None
    time: dt.time | None = None
    time_unknown: bool = True
    note: Str200 = ""


class Holiday(In):
    date: dt.date
    name: Annotated[str, Field(min_length=1, max_length=80)]


class TripSettings(In):
    daily_start: time = time(8, 0)
    daily_end: time = time(22, 0)
    arrival: DayEdge = DayEdge()
    departure: DayEdge = DayEdge()
    pace: Literal["relaxed", "moderate", "packed"] = "moderate"
    buffer_minutes: Annotated[int, Field(ge=0, le=240)] = 30
    weights: dict[str, Annotated[float, Field(ge=0, le=10)]] = Field(default_factory=lambda: dict(DEFAULT_WEIGHTS))
    weather_provider: Literal["open-meteo", "none"] = "open-meteo"
    holidays: list[Holiday] = Field(default_factory=list, max_length=50)
    car_available: bool | None = None
    transit_plan_confirmed: bool | None = None
    currency: Annotated[str, Field(min_length=3, max_length=3)] = "USD"

    @field_validator("weights")
    @classmethod
    def _known_weights(cls, v):
        unknown = set(v) - set(DEFAULT_WEIGHTS)
        if unknown:
            raise ValueError(f"unknown weight(s): {', '.join(sorted(unknown))}")
        return {**DEFAULT_WEIGHTS, **v}


class TripBase(In):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    description: Text = ""
    start_date: date
    end_date: date
    timezone: str = "UTC"
    base_name: Str200 = ""
    base_lat: Annotated[float, Field(ge=-90, le=90)] | None = None
    base_lon: Annotated[float, Field(ge=-180, le=180)] | None = None
    travel_modes: list[Str40] = Field(default_factory=list, max_length=10)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v):
        if v not in _TIMEZONES:
            raise ValueError("unknown IANA timezone")
        return v

    @model_validator(mode="after")
    def _dates(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date is before start_date")
        if (self.end_date - self.start_date).days > 60:
            raise ValueError("trips are limited to 60 days")
        return self


class TripCreate(TripBase):
    settings: TripSettings = Field(default_factory=TripSettings)
    generate_slots: bool = True


class TripUpdate(In):
    expected_revision: int
    name: Annotated[str, Field(min_length=1, max_length=120)] | None = None
    description: Text | None = None
    start_date: date | None = None
    end_date: date | None = None
    timezone: str | None = None
    base_name: Str200 | None = None
    base_lat: Annotated[float, Field(ge=-90, le=90)] | None = None
    base_lon: Annotated[float, Field(ge=-180, le=180)] | None = None
    travel_modes: list[Str40] | None = None
    status: Literal["planning", "active", "archived"] | None = None
    settings: TripSettings | None = None


class TripClone(In):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    start_date: date | None = None  # shift all dates so the trip starts here
    include_activities: bool = True
    include_itinerary: bool = False


class TripDelete(In):
    confirm_name: str


class TripSummary(BaseModel):
    id: str
    name: str
    description: str
    start_date: date
    end_date: date
    timezone: str
    status: str
    base_name: str
    role: str
    member_count: int
    updated_at: datetime


class TripOut(BaseModel):
    id: str
    name: str
    description: str
    start_date: date
    end_date: date
    timezone: str
    base_name: str
    base_lat: float | None
    base_lon: float | None
    travel_modes: list[str]
    status: str
    owner_id: str
    settings: dict
    revision: int
    details_revision: int
    created_at: datetime
    updated_at: datetime


# ---------- tags / places / activities ----------

class TagIn(In):
    dimension: Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[a-z_]+$")]
    value: Annotated[str, Field(min_length=1, max_length=60)]
    label: Annotated[str, Field(min_length=1, max_length=60)] | None = None
    color: Annotated[str, Field(max_length=20, pattern=r"^[a-z]+$")] = "slate"


class TagUpdate(In):
    label: Annotated[str, Field(min_length=1, max_length=60)] | None = None
    color: Annotated[str, Field(max_length=20, pattern=r"^[a-z]+$")] | None = None


class TagOut(Model):
    id: str
    dimension: str
    value: str
    label: str
    color: str


class PlaceIn(In):
    name: Name
    address: Str300 = ""
    lat: Annotated[float, Field(ge=-90, le=90)] | None = None
    lon: Annotated[float, Field(ge=-180, le=180)] | None = None
    coord_precision: Literal["exact", "approximate", "unknown"] = "unknown"
    links: list[Link] = Field(default_factory=list, max_length=10)
    notes: Text = ""


class PlaceUpdate(In):
    expected_revision: int
    name: Name | None = None
    address: Str300 | None = None
    lat: Annotated[float, Field(ge=-90, le=90)] | None = None
    lon: Annotated[float, Field(ge=-180, le=180)] | None = None
    coord_precision: Literal["exact", "approximate", "unknown"] | None = None
    links: list[Link] | None = Field(default=None, max_length=10)
    notes: Text | None = None


class PlaceOut(Model):
    id: str
    name: str
    address: str
    lat: float | None
    lon: float | None
    coord_precision: str
    links: list[dict]
    notes: str
    revision: int


class HoursRuleIn(In):
    kind: Literal["weekly", "exception"]
    weekday: Annotated[int, Field(ge=0, le=6)] | None = None
    date: dt.date | None = None
    opens: time | None = None
    closes: time | None = None
    closed: bool = False
    label: Str80 = ""
    verification_status: Verification = "needs_verification"
    source_url: Annotated[str, Field(max_length=500)] = ""
    last_verified_at: datetime | None = None
    notes: Str300 = ""

    @model_validator(mode="after")
    def _shape(self):
        if self.kind == "weekly" and self.weekday is None:
            raise ValueError("weekly hours need a weekday")
        if self.kind == "exception" and self.date is None:
            raise ValueError("exceptions need a date")
        if not self.closed and (self.opens is None or self.closes is None):
            raise ValueError("give opening and closing times, or mark as closed")
        if self.verification_status == "verified" and not self.source_url:
            raise ValueError("verified hours need a source URL")
        return self


class HoursRuleOut(Model):
    id: str
    kind: str
    weekday: int | None
    date: dt.date | None
    opens: time | None
    closes: time | None
    closed: bool
    label: str
    verification_status: str
    source_url: str
    last_verified_at: datetime | None
    notes: str


class HoursReplace(In):
    expected_revision: int  # the activity's revision
    hours_policy: HoursPolicy
    rules: list[HoursRuleIn] = Field(default_factory=list, max_length=60)


class ActivityFields(In):
    title: Name
    description: Text = ""
    place_id: str | None = None
    activity_type: Annotated[str, Field(max_length=30)] = "sightseeing"
    duration_min_minutes: Annotated[int, Field(ge=0, le=24 * 60)] | None = None
    duration_max_minutes: Annotated[int, Field(ge=0, le=24 * 60)] | None = None
    cost_estimate: Annotated[float, Field(ge=0)] | None = None
    cost_currency: Annotated[str, Field(min_length=3, max_length=3)] = "USD"
    cost_note: Str200 = ""
    priority: Priority = "optional"
    status: ActivityStatus = "candidate"
    archived: bool = False
    links: list[Link] = Field(default_factory=list, max_length=10)
    photo_url: Annotated[str, Field(max_length=500)] = ""
    source_notes: Text = ""
    provenance: Literal["user_assumption", "verified_source"] = "user_assumption"
    min_temp_c: float | None = None
    max_temp_c: float | None = None
    max_wind_kph: Annotated[float, Field(ge=0)] | None = None
    requirements: list[Str40] = Field(default_factory=list, max_length=10)
    travel_minutes_estimate: Annotated[int, Field(ge=0, le=24 * 60)] | None = None
    hours_policy: HoursPolicy = "unknown"
    tag_ids: list[str] = Field(default_factory=list, max_length=40)

    @model_validator(mode="after")
    def _durations(self):
        if (
            self.duration_min_minutes is not None
            and self.duration_max_minutes is not None
            and self.duration_max_minutes < self.duration_min_minutes
        ):
            raise ValueError("maximum duration is less than minimum duration")
        return self


class ActivityCreate(ActivityFields):
    pass


class ActivityUpdate(In):
    """Partial update: only fields that are sent are changed."""

    expected_revision: int
    title: Name | None = None
    description: Text | None = None
    place_id: str | None = None
    activity_type: Annotated[str, Field(max_length=30)] | None = None
    duration_min_minutes: Annotated[int, Field(ge=0, le=24 * 60)] | None = None
    duration_max_minutes: Annotated[int, Field(ge=0, le=24 * 60)] | None = None
    cost_estimate: Annotated[float, Field(ge=0)] | None = None
    cost_currency: Annotated[str, Field(min_length=3, max_length=3)] | None = None
    cost_note: Str200 | None = None
    priority: Priority | None = None
    status: ActivityStatus | None = None
    archived: bool | None = None
    links: list[Link] | None = Field(default=None, max_length=10)
    photo_url: Annotated[str, Field(max_length=500)] | None = None
    source_notes: Text | None = None
    provenance: Literal["user_assumption", "verified_source"] | None = None
    min_temp_c: float | None = None
    max_temp_c: float | None = None
    max_wind_kph: Annotated[float, Field(ge=0)] | None = None
    requirements: list[Str40] | None = Field(default=None, max_length=10)
    travel_minutes_estimate: Annotated[int, Field(ge=0, le=24 * 60)] | None = None
    hours_policy: HoursPolicy | None = None
    tag_ids: list[str] | None = Field(default=None, max_length=40)


class VoteOut(BaseModel):
    user_id: str
    vote: str
    favorite: bool
    note: str


class ActivityOut(BaseModel):
    id: str
    title: str
    description: str
    place_id: str | None
    activity_type: str
    duration_min_minutes: int | None
    duration_max_minutes: int | None
    duration_class: str | None
    cost_estimate: float | None
    cost_currency: str
    cost_note: str
    priority: str
    status: str
    archived: bool
    links: list[dict]
    photo_url: str
    source_notes: str
    provenance: str
    min_temp_c: float | None
    max_temp_c: float | None
    max_wind_kph: float | None
    requirements: list[str]
    travel_minutes_estimate: int | None
    hours_policy: str
    hours: list[HoursRuleOut]
    tag_ids: list[str]
    votes: list[VoteOut]
    comment_count: int
    created_by: str | None
    updated_by: str | None
    revision: int
    created_at: datetime
    updated_at: datetime


class VoteIn(In):
    vote: Vote | None = None
    favorite: bool | None = None
    note: Str300 | None = None


# ---------- slots / constraints / itinerary ----------

class SlotFields(In):
    date: dt.date
    start_time: time
    end_time: time
    name: Annotated[str, Field(min_length=1, max_length=40)]
    kind: Literal["morning", "afternoon", "evening", "full_day", "custom"] = "custom"
    allowed_distance_classes: list[Str40] | None = None
    max_radius_km: Annotated[float, Field(gt=0, le=2000)] | None = None
    notes: Text = ""
    is_locked: bool = False

    @model_validator(mode="after")
    def _times(self):
        if self.end_time <= self.start_time:
            raise ValueError("slot must end after it starts")
        return self


class SlotCreate(SlotFields):
    pass


class SlotUpdate(In):
    expected_revision: int
    date: dt.date | None = None
    start_time: time | None = None
    end_time: time | None = None
    name: Annotated[str, Field(min_length=1, max_length=40)] | None = None
    kind: Literal["morning", "afternoon", "evening", "full_day", "custom"] | None = None
    allowed_distance_classes: list[Str40] | None = None
    max_radius_km: Annotated[float, Field(gt=0, le=2000)] | None = None
    notes: Text | None = None
    is_locked: bool | None = None


class WeatherOverrideIn(In):
    expected_revision: int
    condition: WeatherCondition | None  # null clears the override
    note: Str200 = ""


class SlotOut(BaseModel):
    id: str
    date: dt.date
    start_time: time
    end_time: time
    name: str
    kind: str
    allowed_distance_classes: list[str] | None
    max_radius_km: float | None
    weather_override: str | None
    weather_override_note: str
    weather_override_by: str | None
    weather_override_at: datetime | None
    notes: str
    is_locked: bool
    revision: int


class ConstraintFields(In):
    scope: Literal["trip", "date", "slot", "activity"]
    scope_date: date | None = None
    slot_id: str | None = None
    activity_id: str | None = None
    kind: Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[a-z_]+$")]
    strength: Literal["hard", "soft"]
    operator: Annotated[str, Field(max_length=12)] = "eq"
    value: object = None
    enabled: bool = True
    provenance: Provenance = "manual"
    note: Str300 = ""

    @model_validator(mode="after")
    def _scope_target(self):
        need = {"date": "scope_date", "slot": "slot_id", "activity": "activity_id"}.get(self.scope)
        if need and getattr(self, need) is None:
            raise ValueError(f"{self.scope}-scoped rules need {need}")
        return self


class ConstraintCreate(ConstraintFields):
    pass


class ConstraintUpdate(In):
    expected_revision: int
    strength: Literal["hard", "soft"] | None = None
    operator: Annotated[str, Field(max_length=12)] | None = None
    value: object = None
    enabled: bool | None = None
    provenance: Provenance | None = None
    note: Str300 | None = None


class ConstraintOut(Model):
    id: str
    scope: str
    scope_date: date | None
    slot_id: str | None
    activity_id: str | None
    kind: str
    strength: str
    operator: str
    value: object
    enabled: bool
    provenance: str
    note: str
    created_by: str | None
    revision: int


class ItemPlacement(In):
    """Where/when an item goes. Times are wall-clock times in the trip's timezone."""

    slot_id: str | None = None
    local_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None


class ItemCreate(ItemPlacement):
    activity_id: str
    notes: Text = ""
    locked: bool = False
    time_flexible: bool = False
    override_reason: Str300 = ""


class ItemUpdate(ItemPlacement):
    expected_revision: int
    notes: Text | None = None
    status: ItemStatus | None = None
    locked: bool | None = None
    time_flexible: bool | None = None
    override_reason: Str300 | None = None
    position: int | None = None


class ItemValidate(ItemPlacement):
    activity_id: str
    item_id: str | None = None


class ItemOut(BaseModel):
    id: str
    activity_id: str
    slot_id: str | None
    start_at: datetime
    end_at: datetime
    local_date: date
    local_start: time
    local_end: time
    time_flexible: bool
    status: str
    locked: bool
    position: int
    notes: str
    override_reason: str
    override_codes: list[str]
    created_by: str | None
    updated_by: str | None
    revision: int
    updated_at: datetime


class ReasonOut(BaseModel):
    code: str
    severity: str
    message: str
    component: str | None
    overridable: bool


class EvaluationOut(BaseModel):
    activity_id: str
    status: str
    score: float
    components: dict[str, float]
    reasons: list[ReasonOut]
    start_at: datetime | None
    end_at: datetime | None
    local_start: time | None
    local_end: time | None


class ItemMutationOut(BaseModel):
    item: ItemOut | None
    evaluation: EvaluationOut | None
    trip_revision: int


class ItemEvaluationOut(BaseModel):
    item_id: str
    status: str
    reasons: list[ReasonOut]


class RecommendationsOut(BaseModel):
    slot_id: str
    weather: dict
    weights: dict[str, float]
    results: list[EvaluationOut]


# ---------- comments / changes / snapshot ----------

class CommentIn(In):
    activity_id: str | None = None
    itinerary_item_id: str | None = None
    body: Annotated[str, Field(min_length=1, max_length=2000)]

    @model_validator(mode="after")
    def _target(self):
        if (self.activity_id is None) == (self.itinerary_item_id is None):
            raise ValueError("comment on exactly one activity or itinerary item")
        return self


class CommentUpdate(In):
    body: Annotated[str, Field(min_length=1, max_length=2000)]


class CommentOut(BaseModel):
    id: str
    activity_id: str | None
    itinerary_item_id: str | None
    user: UserOut | None
    body: str
    created_at: datetime
    edited_at: datetime | None


class ChangeOut(BaseModel):
    id: int
    trip_revision: int
    actor: UserOut | None
    action: str
    entity_type: str
    entity_id: str
    summary: str
    undoable: bool
    undone: bool
    created_at: datetime


class ScratchFields(In):
    activity_id: str | None = None
    title: Str200 = ""
    date: dt.date
    start_time: time
    end_time: time
    notes: Text = ""

    @model_validator(mode="after")
    def _check(self):
        if not self.activity_id and not self.title.strip():
            raise ValueError("pick an activity or type a title")
        if self.end_time <= self.start_time:
            raise ValueError("end must be after start")
        return self


class ScratchCreate(ScratchFields):
    pass


class ScratchUpdate(In):
    expected_revision: int
    activity_id: str | None = None
    title: Str200 | None = None
    date: dt.date | None = None
    start_time: time | None = None
    end_time: time | None = None
    notes: Text | None = None


class ScratchOut(Model):
    id: str
    activity_id: str | None
    title: str
    date: dt.date
    start_time: time
    end_time: time
    notes: str
    created_by: str | None
    updated_by: str | None
    revision: int
    updated_at: datetime


class ScratchPromote(In):
    keep: bool = False  # keep the draft after copying it into the itinerary
    override_reason: Str300 = ""


class ScratchPromoteOut(ItemMutationOut):
    activity_created: bool = False


class SnapshotOut(BaseModel):
    trip: TripOut
    role: str
    me: UserOut
    members: list[MemberOut]
    tags: list[TagOut]
    places: list[PlaceOut]
    activities: list[ActivityOut]
    slots: list[SlotOut]
    constraints: list[ConstraintOut]
    items: list[ItemOut]
    scratch: list[ScratchOut] = []
    trip_revision: int
