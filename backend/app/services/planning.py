"""Bridges ORM rows and the pure matching engine; resolves and validates itinerary placements."""
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from .. import schemas as S
from ..engine.evaluate import _duration_target, evaluate_placement, free_gaps, recommend_for_slot
from ..engine.types import (
    ActivityFacts,
    ConstraintFacts,
    Evaluation,
    HoursRule,
    PlacedItem,
    SlotFacts,
    TripFacts,
    WeatherFacts,
)
from ..errors import ApiError, not_found
from ..models import Activity, ActivityPreference, Constraint, ItineraryItem, TimeSlot, Trip, TripMembership
from .timeutil import local_dt, to_local
from .weather import WeatherLookup, WeatherService


def trip_facts(trip: Trip, member_count: int) -> TripFacts:
    st = trip.settings or {}
    holidays = {}
    for h in st.get("holidays", []):
        try:
            holidays[date.fromisoformat(h["date"])] = h["name"]
        except (KeyError, ValueError):
            continue

    def t(v):
        try:
            return time.fromisoformat(v) if v else None
        except ValueError:
            return None

    return TripFacts(
        timezone=trip.timezone, start_date=trip.start_date, end_date=trip.end_date, holidays=holidays,
        buffer_minutes=int(st.get("buffer_minutes", 30)), pace=st.get("pace", "moderate"),
        weights=st.get("weights") or {}, car_available=st.get("car_available"),
        transit_plan_confirmed=st.get("transit_plan_confirmed"), daily_start=t(st.get("daily_start")),
        daily_end=t(st.get("daily_end")), base_lat=trip.base_lat, base_lon=trip.base_lon, member_count=member_count,
    )


def activity_facts(a: Activity, votes: list[str]) -> ActivityFacts:
    dims: dict[str, set] = {}
    for tag in a.tags:
        dims.setdefault(tag.dimension, set()).add(tag.value)
    suit = dims.get("weather_suitability")
    # If several suitability tags are set, use the most cautious one.
    suit_value = next((s for s in ("dry_only", "light_rain_ok", "any_weather") if suit and s in suit), None)
    return ActivityFacts(
        id=a.id, title=a.title, priority=a.priority, activity_type=a.activity_type,
        duration_min=a.duration_min_minutes, duration_max=a.duration_max_minutes,
        environments=frozenset(dims.get("environment", ())), distances=frozenset(dims.get("distance", ())),
        weather_suitability=suit_value, categories=frozenset(dims.get("category", ())),
        min_temp_c=a.min_temp_c, max_temp_c=a.max_temp_c, max_wind_kph=a.max_wind_kph,
        requirements=tuple(a.requirements or ()), hours_policy=a.hours_policy,
        hours=tuple(HoursRule(kind=h.kind, weekday=h.weekday, date=h.date, opens=h.opens, closes=h.closes,
                              closed=h.closed, label=h.label, verification_status=h.verification_status,
                              source_url=h.source_url) for h in a.hours),
        lat=a.place.lat if a.place else None, lon=a.place.lon if a.place else None,
        cost_estimate=a.cost_estimate, votes=tuple(votes), archived=a.archived,
    )


def slot_bounds(slot: TimeSlot, tz_name: str) -> tuple[datetime, datetime]:
    start = local_dt(slot.date, slot.start_time, tz_name)
    end = local_dt(slot.date, slot.end_time, tz_name)
    return start, end


def slot_facts(slot: TimeSlot, trip: Trip) -> SlotFacts:
    start, end = slot_bounds(slot, trip.timezone)
    return SlotFacts(id=slot.id, date=slot.date, start=start, end=end, name=slot.name, kind=slot.kind,
                     allowed_distance_classes=tuple(slot.allowed_distance_classes) if slot.allowed_distance_classes else None,
                     max_radius_km=slot.max_radius_km, is_locked=slot.is_locked)


def constraint_facts(cs: list[Constraint]) -> list[ConstraintFacts]:
    return [ConstraintFacts(id=c.id, scope=c.scope, kind=c.kind, strength=c.strength, value=c.value, operator=c.operator,
                            scope_date=c.scope_date, slot_id=c.slot_id, activity_id=c.activity_id, note=c.note,
                            provenance=c.provenance) for c in cs if c.enabled]


class PlanningContext:
    """Everything needed to evaluate placements for one trip, loaded once per request."""

    def __init__(self, db: Session, trip: Trip, weather: WeatherService):
        self.db, self.trip = db, trip
        tid = trip.id
        self.activities: dict[str, Activity] = {
            a.id: a for a in db.scalars(select(Activity).where(Activity.trip_id == tid)
                                        .options(selectinload(Activity.tags), selectinload(Activity.hours),
                                                 selectinload(Activity.place)))
        }
        votes: dict[str, list[str]] = {}
        for v in db.scalars(select(ActivityPreference).where(ActivityPreference.trip_id == tid)):
            votes.setdefault(v.activity_id, []).append(v.vote)
        self.votes = votes
        self.slots: dict[str, TimeSlot] = {s.id: s for s in db.scalars(select(TimeSlot).where(TimeSlot.trip_id == tid))}
        self.constraints = constraint_facts(list(db.scalars(select(Constraint).where(Constraint.trip_id == tid))))
        self.items: dict[str, ItineraryItem] = {i.id: i for i in db.scalars(select(ItineraryItem).where(ItineraryItem.trip_id == tid))}
        members = db.scalar(select(func.count()).select_from(TripMembership).where(TripMembership.trip_id == tid)) or 1
        self.trip_facts = trip_facts(trip, members)
        self.weather: WeatherLookup = weather.lookup(db, trip, list(self.activities.values()))
        self._afacts: dict[str, ActivityFacts] = {}

    # ---- facts ----
    def afacts(self, activity_id: str) -> ActivityFacts:
        if activity_id not in self._afacts:
            self._afacts[activity_id] = activity_facts(self.activities[activity_id], self.votes.get(activity_id, []))
        return self._afacts[activity_id]

    def placed(self, exclude: str | None = None) -> list[PlacedItem]:
        tzn = self.trip.timezone
        out = []
        for i in self.items.values():
            if i.id == exclude or i.status == "skipped":
                continue
            a = self.activities.get(i.activity_id)
            af = self.afacts(i.activity_id) if a else None
            out.append(PlacedItem(id=i.id, activity_id=i.activity_id, title=a.title if a else "?",
                                  start=to_local(i.start_at, tzn), end=to_local(i.end_at, tzn), locked=i.locked,
                                  slot_id=i.slot_id, categories=af.categories if af else frozenset(),
                                  lat=af.lat if af else None, lon=af.lon if af else None))
        return out

    def slot_at(self, start_local: datetime) -> TimeSlot | None:
        for s in self.slots.values():
            s_start, s_end = slot_bounds(s, self.trip.timezone)
            if s_start <= start_local < s_end:
                return s
        return None

    def weather_for(self, activity_id: str, start: datetime, end: datetime, slot: TimeSlot | None) -> WeatherFacts:
        af = self.afacts(activity_id)
        use_activity_loc = af.lat is not None and af.distances and not af.distances <= {"local"}
        a = self.activities[activity_id]
        return self.weather.facts(start.astimezone(timezone.utc), end.astimezone(timezone.utc), slot,
                                  af.lat if use_activity_loc else None, af.lon if use_activity_loc else None,
                                  a.place.name if use_activity_loc and a.place else "")

    # ---- evaluation ----
    def evaluate(self, activity_id: str, start: datetime, end: datetime, slot: TimeSlot | None,
                 exclude_item_id: str | None = None) -> Evaluation:
        tzn = self.trip.timezone
        start, end = to_local(start, tzn), to_local(end, tzn)
        weather_slot = slot or self.slot_at(start)
        return evaluate_placement(
            self.trip_facts, self.afacts(activity_id), start, end,
            slot_facts(slot, self.trip) if slot else None,
            self.weather_for(activity_id, start, end, weather_slot),
            self.constraints, self.placed(), exclude_item_id=exclude_item_id,
        )

    def recommendations(self, slot: TimeSlot) -> list[Evaluation]:
        sf = slot_facts(slot, self.trip)
        scheduled = {i.activity_id for i in self.items.values() if i.status != "skipped"}
        facts = [self.afacts(a.id) for a in self.activities.values() if not a.archived and a.status != "skipped"]
        return recommend_for_slot(self.trip_facts, sf, facts,
                                  lambda af: self.weather_for(af.id, sf.start, sf.end, slot),
                                  self.constraints, self.placed(), scheduled)

    def evaluate_items(self) -> dict[str, Evaluation]:
        out = {}
        for i in self.items.values():
            if i.activity_id in self.activities:
                out[i.id] = self.evaluate(i.activity_id, i.start_at, i.end_at,
                                          self.slots.get(i.slot_id) if i.slot_id else None, exclude_item_id=i.id)
        return out

    def slot_weather_summary(self, slot: TimeSlot) -> dict:
        start, end = slot_bounds(slot, self.trip.timezone)
        fc = self.weather.forecast(start.astimezone(timezone.utc), end.astimezone(timezone.utc))
        effective = slot.weather_override or (fc["condition"] if fc else "unknown")
        return {
            "slot_id": slot.id,
            "effective": effective,
            "effective_source": "override" if slot.weather_override else ("forecast" if fc else "none"),
            "override": ({"condition": slot.weather_override, "note": slot.weather_override_note,
                          "by": slot.weather_override_by,
                          "at": slot.weather_override_at.isoformat() if slot.weather_override_at else None}
                         if slot.weather_override else None),
            "forecast": fc,
        }


def evaluation_out(ev: Evaluation, tz_name: str) -> S.EvaluationOut:
    ls = to_local(ev.start, tz_name) if ev.start else None
    le = to_local(ev.end, tz_name) if ev.end else None
    return S.EvaluationOut(
        activity_id=ev.activity_id, status=ev.status, score=ev.score, components=ev.components,
        reasons=[S.ReasonOut(**r.as_dict()) for r in ev.reasons],
        start_at=ev.start.astimezone(timezone.utc) if ev.start else None,
        end_at=ev.end.astimezone(timezone.utc) if ev.end else None,
        local_start=ls.time().replace(tzinfo=None) if ls else None,
        local_end=le.time().replace(tzinfo=None) if le else None,
    )


# ---------- placement ----------

def resolve_placement(ctx: PlanningContext, activity: Activity, body: S.ItemPlacement,
                      existing: ItineraryItem | None = None) -> tuple[TimeSlot | None, datetime, datetime]:
    """Work out the slot and aware start/end for a create or move request. Raises 422 for impossible input."""
    trip, tzn = ctx.trip, ctx.trip.timezone
    sent = body.model_fields_set

    slot = ctx.slots.get(existing.slot_id) if existing and existing.slot_id else None
    slot_changed = False
    if "slot_id" in sent:
        if body.slot_id is None:
            slot = None
        else:
            slot = ctx.slots.get(body.slot_id)
            if slot is None:
                raise not_found("Time slot not found.")
        slot_changed = existing is None or body.slot_id != existing.slot_id

    _, dpref, _ = _duration_target(ctx.afacts(activity.id))
    if existing is not None:
        dpref = int((existing.end_at - existing.start_at).total_seconds() // 60) or dpref
        cur_start, cur_end = to_local(existing.start_at, tzn), to_local(existing.end_at, tzn)
    times_sent = bool(sent & {"local_date", "start_time", "end_time"})

    if times_sent:
        day = body.local_date or (slot.date if slot and (slot_changed or existing is None) else None) \
            or (cur_start.date() if existing else None)
        if day is None:
            raise ApiError(422, "validation_error", "Give a date or a time slot.")
        st = body.start_time or (cur_start.time().replace(tzinfo=None) if existing else (slot.start_time if slot else None))
        if st is None:
            raise ApiError(422, "validation_error", "Give a start time.")
        start = local_dt(day, st, tzn)
        if body.end_time is not None:
            end = local_dt(day, body.end_time, tzn)
        elif existing is not None:
            end = start + (cur_end - cur_start)
        else:
            end = start + timedelta(minutes=dpref)
    elif slot is not None and (slot_changed or existing is None):
        s_facts = slot_facts(slot, trip)
        gaps = free_gaps(s_facts, ctx.placed(exclude=existing.id if existing else None))
        fit = next((g for g in gaps if (g[1] - g[0]) >= timedelta(minutes=dpref)), None)
        start = fit[0] if fit else (gaps[0][0] if gaps else s_facts.start)
        end = start + timedelta(minutes=dpref)
    elif existing is not None:
        start, end = cur_start, cur_end
    else:
        raise ApiError(422, "validation_error", "Give a time slot or a date and start time.")

    if end <= start:
        raise ApiError(422, "invalid_time_range", "End time must be after start time.")
    if end - start > timedelta(hours=24):
        raise ApiError(422, "invalid_time_range", "Items can be at most 24 hours long.")
    local_day = start.date()
    if not (trip.start_date <= local_day <= trip.end_date):
        raise ApiError(422, "outside_trip", f"{local_day} is outside the trip dates ({trip.start_date} – {trip.end_date}).")
    return slot, start.astimezone(timezone.utc), end.astimezone(timezone.utc)


def check_blocks(ev: Evaluation, override_reason: str, prior_codes: list[str] | None = None) -> list[str]:
    """Return the block codes being overridden, or raise 422 if blocked without a reason."""
    codes = ev.block_codes
    if not codes:
        return []
    if override_reason.strip():
        return codes
    if prior_codes and set(codes) <= set(prior_codes):
        return codes
    raise ApiError(
        422, "placement_blocked",
        "This conflicts with a hard rule. Choose another time, or schedule it anyway with a reason.",
        {"reasons": [r.as_dict() for r in ev.reasons if r.severity == "block"],
         "all_reasons": [r.as_dict() for r in ev.reasons], "status": ev.status, "score": ev.score},
    )


def sync_activity_status(db: Session, activity: Activity) -> None:
    """Keep an activity's status in line with its itinerary items (unless done or skipped by hand)."""
    if activity.status in ("completed", "skipped"):
        return
    items = list(db.scalars(select(ItineraryItem).where(ItineraryItem.activity_id == activity.id,
                                                         ItineraryItem.status != "skipped")))
    new = "locked" if any(i.locked for i in items) else "planned" if items else "candidate"
    if new != activity.status:
        activity.status = new
        activity.revision += 1


def get_activity(db: Session, trip_id: str, activity_id: str) -> Activity:
    a = db.get(Activity, activity_id)
    if a is None or a.trip_id != trip_id:
        raise not_found("Activity not found.")
    return a
