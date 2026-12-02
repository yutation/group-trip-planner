"""Plain data passed into the matching engine. Nothing here touches the database or the network."""
import datetime as dt
from dataclasses import dataclass, field
from datetime import date, datetime, time

# Severity of a reason, from worst to best.
BLOCK, WARN, INFO, GOOD = "block", "warn", "info", "good"
# Result status of an evaluation.
BLOCKED, WARNING, ELIGIBLE = "blocked", "warning", "eligible"

WEATHER_CONDITIONS = ("clear", "cloudy", "dry", "light_rain", "rain", "snow", "unknown")
DEFAULT_WEIGHTS = {"weather": 0.30, "interest": 0.25, "distance": 0.20, "priority": 0.15, "schedule": 0.10}


@dataclass(frozen=True)
class HoursRule:
    kind: str  # weekly | exception
    weekday: int | None = None  # 0 = Monday
    date: dt.date | None = None
    opens: time | None = None
    closes: time | None = None
    closed: bool = False
    label: str = ""
    verification_status: str = "needs_verification"  # verified | needs_verification | user_assumption | unknown
    source_url: str = ""

    @property
    def verified(self) -> bool:
        return self.verification_status == "verified"


@dataclass(frozen=True)
class ActivityFacts:
    id: str
    title: str
    priority: str = "optional"
    activity_type: str = "sightseeing"
    duration_min: int | None = None  # minutes
    duration_max: int | None = None
    environments: frozenset[str] = frozenset()
    distances: frozenset[str] = frozenset()
    weather_suitability: str | None = None  # dry_only | light_rain_ok | any_weather
    categories: frozenset[str] = frozenset()
    min_temp_c: float | None = None
    max_temp_c: float | None = None
    max_wind_kph: float | None = None
    requirements: tuple[str, ...] = ()
    hours_policy: str = "unknown"  # scheduled | not_applicable | unknown
    hours: tuple[HoursRule, ...] = ()
    lat: float | None = None
    lon: float | None = None
    cost_estimate: float | None = None
    votes: tuple[str, ...] = ()  # like | neutral | skip, one per member who voted
    archived: bool = False


@dataclass(frozen=True)
class SlotFacts:
    id: str
    date: dt.date
    start: datetime  # aware, trip timezone
    end: datetime
    name: str = ""
    kind: str = "custom"
    allowed_distance_classes: tuple[str, ...] | None = None
    max_radius_km: float | None = None
    base_lat: float | None = None
    base_lon: float | None = None
    is_locked: bool = False


@dataclass(frozen=True)
class WeatherFacts:
    """Effective planning weather for a time window plus what the forecast says."""

    condition: str = "unknown"  # one of WEATHER_CONDITIONS
    source: str = "none"  # override | forecast | none
    forecast_condition: str | None = None
    precip_prob_max: float | None = None
    temp_min: float | None = None
    temp_max: float | None = None
    wind_max: float | None = None
    override_note: str = ""
    location_label: str = ""


@dataclass(frozen=True)
class ConstraintFacts:
    id: str
    scope: str  # trip | date | slot | activity
    kind: str
    strength: str  # hard | soft
    value: object = None
    operator: str = "eq"
    scope_date: date | None = None
    slot_id: str | None = None
    activity_id: str | None = None
    note: str = ""
    provenance: str = "manual"


@dataclass(frozen=True)
class PlacedItem:
    id: str
    activity_id: str
    title: str
    start: datetime
    end: datetime
    locked: bool = False
    slot_id: str | None = None
    categories: frozenset[str] = frozenset()
    lat: float | None = None
    lon: float | None = None


@dataclass(frozen=True)
class TripFacts:
    timezone: str
    start_date: date
    end_date: date
    holidays: dict = field(default_factory=dict)  # date -> name
    buffer_minutes: int = 30
    pace: str = "moderate"  # relaxed | moderate | packed
    weights: dict = field(default_factory=lambda: dict(DEFAULT_WEIGHTS))
    car_available: bool | None = None
    transit_plan_confirmed: bool | None = None
    daily_start: time | None = None
    daily_end: time | None = None
    base_lat: float | None = None
    base_lon: float | None = None
    member_count: int = 1


@dataclass
class Reason:
    code: str
    severity: str
    message: str
    component: str | None = None
    overridable: bool = True

    def as_dict(self) -> dict:
        return {
            "code": self.code,
            "severity": self.severity,
            "message": self.message,
            "component": self.component,
            "overridable": self.overridable,
        }


@dataclass
class Evaluation:
    activity_id: str
    status: str
    score: float  # 0-100
    components: dict[str, float]
    reasons: list[Reason]
    start: datetime | None = None
    end: datetime | None = None

    @property
    def block_codes(self) -> list[str]:
        return [r.code for r in self.reasons if r.severity == BLOCK]
