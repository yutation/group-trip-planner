"""Trip lifecycle: create, export, import (also used for seeds and cloning)."""
import datetime as dt
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import schemas as S
from ..db import utcnow
from ..errors import ApiError
from ..models import (
    Activity,
    Comment,
    Constraint,
    ItineraryItem,
    OpeningHours,
    Place,
    ScratchItem,
    Tag,
    TimeSlot,
    Trip,
    TripMembership,
    User,
)
from .defaults import DEFAULT_SLOTS, DEFAULT_TAGS
from .timeutil import local_dt, to_local

FORMAT = "travel-planner-trip"
VERSION = 1


def add_default_tags(db: Session, trip: Trip) -> dict[tuple[str, str], Tag]:
    tags = {}
    for dim, value, label, color in DEFAULT_TAGS:
        t = Tag(trip_id=trip.id, dimension=dim, value=value, label=label, color=color)
        db.add(t)
        tags[(dim, value)] = t
    return tags


def generate_slots(db: Session, trip: Trip) -> None:
    d = trip.start_date
    while d <= trip.end_date:
        for name, kind, st, et in DEFAULT_SLOTS:
            db.add(TimeSlot(trip_id=trip.id, date=d, start_time=st, end_time=et, name=name, kind=kind))
        d += timedelta(days=1)


def create_trip(db: Session, owner: User, body: S.TripCreate) -> Trip:
    trip = Trip(name=body.name, description=body.description, start_date=body.start_date, end_date=body.end_date,
                timezone=body.timezone, base_name=body.base_name, base_lat=body.base_lat, base_lon=body.base_lon,
                travel_modes=body.travel_modes, owner_id=owner.id, settings=body.settings.model_dump(mode="json"),
                revision=1)
    db.add(trip)
    db.flush()
    db.add(TripMembership(trip_id=trip.id, user_id=owner.id, role="owner"))
    add_default_tags(db, trip)
    if body.generate_slots:
        generate_slots(db, trip)
    return trip


# ---------- export ----------

def _t(v: time | None) -> str | None:
    return v.strftime("%H:%M") if v else None


def export_trip(db: Session, trip: Trip) -> dict:
    tid, tzn = trip.id, trip.timezone
    places = list(db.scalars(select(Place).where(Place.trip_id == tid).order_by(Place.name)))
    acts = list(db.scalars(select(Activity).where(Activity.trip_id == tid).order_by(Activity.created_at)
                           .options(selectinload(Activity.tags), selectinload(Activity.hours))))
    slots = list(db.scalars(select(TimeSlot).where(TimeSlot.trip_id == tid).order_by(TimeSlot.date, TimeSlot.start_time)))
    pkey = {p.id: f"place-{n + 1}" for n, p in enumerate(places)}
    akey = {a.id: f"activity-{n + 1}" for n, a in enumerate(acts)}
    skey = {s.id: f"slot-{n + 1}" for n, s in enumerate(slots)}
    items = []
    for i in db.scalars(select(ItineraryItem).where(ItineraryItem.trip_id == tid).order_by(ItineraryItem.start_at)):
        ls, le = to_local(i.start_at, tzn), to_local(i.end_at, tzn)
        items.append({"activity": akey.get(i.activity_id), "slot": skey.get(i.slot_id), "local_date": ls.date().isoformat(),
                      "start_time": _t(ls.time()), "end_time": _t(le.time()), "time_flexible": i.time_flexible,
                      "status": i.status, "locked": i.locked, "position": i.position, "notes": i.notes,
                      "override_reason": i.override_reason})
    comments = [{"activity": akey.get(c.activity_id), "author": c.user.display_name if c.user else None,
                 "body": c.body, "created_at": c.created_at.isoformat()}
                for c in db.scalars(select(Comment).where(Comment.trip_id == tid).order_by(Comment.created_at))]
    return {
        "format": FORMAT, "version": VERSION, "exported_at": utcnow().isoformat(),
        "trip": {"name": trip.name, "description": trip.description, "start_date": trip.start_date.isoformat(),
                 "end_date": trip.end_date.isoformat(), "timezone": tzn, "base_name": trip.base_name,
                 "base_lat": trip.base_lat, "base_lon": trip.base_lon, "travel_modes": trip.travel_modes or [],
                 "settings": trip.settings or {}},
        "tags": [{"dimension": t.dimension, "value": t.value, "label": t.label, "color": t.color}
                 for t in db.scalars(select(Tag).where(Tag.trip_id == tid).order_by(Tag.dimension, Tag.value))],
        "places": [{"key": pkey[p.id], "name": p.name, "address": p.address, "lat": p.lat, "lon": p.lon,
                    "coord_precision": p.coord_precision, "links": p.links or [], "notes": p.notes} for p in places],
        "activities": [{
            "key": akey[a.id], "title": a.title, "description": a.description, "place": pkey.get(a.place_id),
            "activity_type": a.activity_type, "duration_min_minutes": a.duration_min_minutes,
            "duration_max_minutes": a.duration_max_minutes, "cost_estimate": a.cost_estimate,
            "cost_currency": a.cost_currency, "cost_note": a.cost_note, "priority": a.priority, "status": a.status,
            "archived": a.archived, "links": a.links or [], "photo_url": a.photo_url, "source_notes": a.source_notes,
            "provenance": a.provenance, "min_temp_c": a.min_temp_c, "max_temp_c": a.max_temp_c,
            "max_wind_kph": a.max_wind_kph, "requirements": a.requirements or [],
            "travel_minutes_estimate": a.travel_minutes_estimate, "hours_policy": a.hours_policy,
            "tags": [f"{t.dimension}:{t.value}" for t in a.tags],
            "hours": [{"kind": h.kind, "weekday": h.weekday, "date": h.date.isoformat() if h.date else None,
                       "opens": _t(h.opens), "closes": _t(h.closes), "closed": h.closed, "label": h.label,
                       "verification_status": h.verification_status, "source_url": h.source_url,
                       "last_verified_at": h.last_verified_at.isoformat() if h.last_verified_at else None,
                       "notes": h.notes} for h in a.hours],
        } for a in acts],
        "slots": [{"key": skey[s.id], "date": s.date.isoformat(), "start_time": _t(s.start_time), "end_time": _t(s.end_time),
                   "name": s.name, "kind": s.kind, "allowed_distance_classes": s.allowed_distance_classes,
                   "max_radius_km": s.max_radius_km, "weather_override": s.weather_override,
                   "weather_override_note": s.weather_override_note, "notes": s.notes, "is_locked": s.is_locked}
                  for s in slots],
        "constraints": [{"scope": c.scope, "scope_date": c.scope_date.isoformat() if c.scope_date else None,
                         "slot": skey.get(c.slot_id), "activity": akey.get(c.activity_id), "kind": c.kind,
                         "strength": c.strength, "operator": c.operator, "value": c.value, "enabled": c.enabled,
                         "provenance": c.provenance, "note": c.note}
                        for c in db.scalars(select(Constraint).where(Constraint.trip_id == tid).order_by(Constraint.created_at))],
        "itinerary": items,
        "scratch": [{"activity": akey.get(x.activity_id), "title": x.title, "date": x.date.isoformat(),
                     "start_time": _t(x.start_time), "end_time": _t(x.end_time), "notes": x.notes}
                    for x in db.scalars(select(ScratchItem).where(ScratchItem.trip_id == tid)
                                        .order_by(ScratchItem.date, ScratchItem.start_time))],
        "comments": comments,
    }


# ---------- import ----------

class _Loose(BaseModel):
    model_config = ConfigDict(extra="ignore")


class ImpTrip(_Loose):
    name: Annotated[str, Field(min_length=1, max_length=120)]
    description: str = ""
    start_date: date
    end_date: date
    timezone: str
    base_name: str = ""
    base_lat: float | None = None
    base_lon: float | None = None
    travel_modes: list[str] = []
    settings: dict = {}


class ImpTag(_Loose):
    dimension: str
    value: str
    label: str | None = None
    color: str = "slate"


class ImpPlace(_Loose):
    key: str
    name: str
    address: str = ""
    lat: float | None = None
    lon: float | None = None
    coord_precision: Literal["exact", "approximate", "unknown"] = "unknown"
    links: list[dict] = []
    notes: str = ""


class ImpHours(_Loose):
    kind: Literal["weekly", "exception"]
    weekday: int | None = None
    date: dt.date | None = None
    opens: time | None = None
    closes: time | None = None
    closed: bool = False
    label: str = ""
    verification_status: S.Verification = "needs_verification"
    source_url: str = ""
    last_verified_at: datetime | None = None
    notes: str = ""


class ImpActivity(_Loose):
    key: str
    title: str
    description: str = ""
    place: str | None = None
    activity_type: str = "sightseeing"
    duration_min_minutes: int | None = None
    duration_max_minutes: int | None = None
    cost_estimate: float | None = None
    cost_currency: str = "USD"
    cost_note: str = ""
    priority: S.Priority = "optional"
    status: S.ActivityStatus = "candidate"
    archived: bool = False
    links: list[dict] = []
    photo_url: str = ""
    source_notes: str = ""
    provenance: Literal["user_assumption", "verified_source"] = "user_assumption"
    min_temp_c: float | None = None
    max_temp_c: float | None = None
    max_wind_kph: float | None = None
    requirements: list[str] = []
    travel_minutes_estimate: int | None = None
    hours_policy: S.HoursPolicy = "unknown"
    tags: list[str] = []
    hours: list[ImpHours] = []


class ImpSlot(_Loose):
    key: str
    date: dt.date
    start_time: time
    end_time: time
    name: str
    kind: str = "custom"
    allowed_distance_classes: list[str] | None = None
    max_radius_km: float | None = None
    weather_override: S.WeatherCondition | None = None
    weather_override_note: str = ""
    notes: str = ""
    is_locked: bool = False


class ImpConstraint(_Loose):
    scope: Literal["trip", "date", "slot", "activity"]
    scope_date: date | None = None
    slot: str | None = None
    activity: str | None = None
    kind: str
    strength: Literal["hard", "soft"]
    operator: str = "eq"
    value: Any = None
    enabled: bool = True
    provenance: S.Provenance = "manual"
    note: str = ""


class ImpItem(_Loose):
    activity: str
    slot: str | None = None
    local_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None
    time_flexible: bool = False
    status: S.ItemStatus = "planned"
    locked: bool = False
    position: int = 0
    notes: str = ""
    override_reason: str = ""


class ImpScratch(_Loose):
    activity: str | None = None
    title: str = ""
    date: dt.date
    start_time: time
    end_time: time
    notes: str = ""


class TripImport(_Loose):
    format: Literal["travel-planner-trip"]
    version: int = 1
    trip: ImpTrip
    tags: list[ImpTag] = []
    places: list[ImpPlace] = []
    activities: list[ImpActivity] = []
    slots: list[ImpSlot] = []
    constraints: list[ImpConstraint] = []
    itinerary: list[ImpItem] = []
    scratch: list[ImpScratch] = []


def _shift(d: date | None, days: int) -> date | None:
    return d + timedelta(days=days) if d else None


def import_trip(db: Session, owner: User, raw: dict, *, name: str | None = None, start_date: date | None = None,
                include_activities: bool = True, include_itinerary: bool = True) -> Trip:
    """Create a new trip from an export/seed document. All records are ordinary, editable rows."""
    try:
        data = TripImport.model_validate(raw)
    except Exception as e:  # pydantic.ValidationError
        raise ApiError(422, "invalid_import", f"Not a valid trip file: {str(e).splitlines()[0]}") from e
    if data.version > VERSION:
        raise ApiError(422, "invalid_import", f"Trip file version {data.version} is newer than this app supports.")

    shift = (start_date - data.trip.start_date).days if start_date else 0
    settings_in = dict(data.trip.settings)
    if shift:
        settings_in["holidays"] = [{**h, "date": _shift(date.fromisoformat(h["date"]), shift).isoformat()}
                                   for h in settings_in.get("holidays", []) if "date" in h]
        for edge in ("arrival", "departure"):
            if isinstance(settings_in.get(edge), dict) and settings_in[edge].get("date"):
                settings_in[edge] = {**settings_in[edge],
                                     "date": _shift(date.fromisoformat(settings_in[edge]["date"]), shift).isoformat()}
    try:
        trip_in = S.TripCreate(
            name=name or data.trip.name, description=data.trip.description,
            start_date=_shift(data.trip.start_date, shift), end_date=_shift(data.trip.end_date, shift),
            timezone=data.trip.timezone, base_name=data.trip.base_name, base_lat=data.trip.base_lat,
            base_lon=data.trip.base_lon, travel_modes=data.trip.travel_modes,
            settings=S.TripSettings.model_validate(settings_in), generate_slots=False,
        )
    except Exception as e:
        raise ApiError(422, "invalid_import", f"Invalid trip details: {str(e).splitlines()[0]}") from e

    trip = Trip(name=trip_in.name, description=trip_in.description, start_date=trip_in.start_date,
                end_date=trip_in.end_date, timezone=trip_in.timezone, base_name=trip_in.base_name,
                base_lat=trip_in.base_lat, base_lon=trip_in.base_lon, travel_modes=trip_in.travel_modes,
                owner_id=owner.id, settings=trip_in.settings.model_dump(mode="json"), revision=1)
    db.add(trip)
    db.flush()
    db.add(TripMembership(trip_id=trip.id, user_id=owner.id, role="owner"))

    tags = add_default_tags(db, trip)
    for t in data.tags:
        if (t.dimension, t.value) not in tags:
            tag = Tag(trip_id=trip.id, dimension=t.dimension, value=t.value, label=t.label or t.value, color=t.color)
            db.add(tag)
            tags[(t.dimension, t.value)] = tag
        else:
            tags[(t.dimension, t.value)].label = t.label or tags[(t.dimension, t.value)].label
            tags[(t.dimension, t.value)].color = t.color
    db.flush()

    slots: dict[str, TimeSlot] = {}
    for s in data.slots:
        slot = TimeSlot(trip_id=trip.id, date=_shift(s.date, shift), start_time=s.start_time, end_time=s.end_time,
                        name=s.name, kind=s.kind, allowed_distance_classes=s.allowed_distance_classes,
                        max_radius_km=s.max_radius_km, weather_override=s.weather_override,
                        weather_override_note=s.weather_override_note, notes=s.notes, is_locked=s.is_locked,
                        weather_override_at=utcnow() if s.weather_override else None,
                        weather_override_by=owner.id if s.weather_override else None)
        db.add(slot)
        slots[s.key] = slot

    places: dict[str, Place] = {}
    acts: dict[str, Activity] = {}
    if include_activities:
        for p in data.places:
            place = Place(trip_id=trip.id, name=p.name, address=p.address, lat=p.lat, lon=p.lon,
                          coord_precision=p.coord_precision, links=p.links, notes=p.notes)
            db.add(place)
            places[p.key] = place
        db.flush()
        for a in data.activities:
            missing = [k for k in a.tags if tuple(k.split(":", 1)) not in tags]
            if missing:
                raise ApiError(422, "invalid_import", f"Activity '{a.title}' uses unknown tag(s): {', '.join(missing)}")
            act = Activity(trip_id=trip.id, title=a.title, description=a.description,
                           place_id=places[a.place].id if a.place in places else None, activity_type=a.activity_type,
                           duration_min_minutes=a.duration_min_minutes, duration_max_minutes=a.duration_max_minutes,
                           cost_estimate=a.cost_estimate, cost_currency=a.cost_currency, cost_note=a.cost_note,
                           priority=a.priority, status=a.status if include_itinerary else
                           ("candidate" if a.status in ("planned", "locked") else a.status),
                           archived=a.archived, links=a.links, photo_url=a.photo_url, source_notes=a.source_notes,
                           provenance=a.provenance, min_temp_c=a.min_temp_c, max_temp_c=a.max_temp_c,
                           max_wind_kph=a.max_wind_kph, requirements=a.requirements,
                           travel_minutes_estimate=a.travel_minutes_estimate, hours_policy=a.hours_policy,
                           created_by=owner.id, updated_by=owner.id)
            act.tags = [tags[tuple(k.split(":", 1))] for k in a.tags]
            act.hours = [OpeningHours(trip_id=trip.id, kind=h.kind, weekday=h.weekday, date=_shift(h.date, shift),
                                      opens=h.opens, closes=h.closes, closed=h.closed, label=h.label,
                                      verification_status=h.verification_status, source_url=h.source_url,
                                      last_verified_at=h.last_verified_at.replace(tzinfo=h.last_verified_at.tzinfo or timezone.utc)
                                      if h.last_verified_at else None, notes=h.notes, position=n)
                         for n, h in enumerate(a.hours)]
            db.add(act)
            acts[a.key] = act
        db.flush()

    for c in data.constraints:
        if c.scope == "activity" and c.activity not in acts:
            continue
        if c.scope == "slot" and c.slot not in slots:
            continue
        db.add(Constraint(trip_id=trip.id, scope=c.scope, scope_date=_shift(c.scope_date, shift),
                          slot_id=slots[c.slot].id if c.slot in slots else None,
                          activity_id=acts[c.activity].id if c.activity in acts else None, kind=c.kind,
                          strength=c.strength, operator=c.operator, value=c.value, enabled=c.enabled,
                          provenance=c.provenance, note=c.note, created_by=owner.id))

    if include_activities and include_itinerary:
        db.flush()
        for it in data.itinerary:
            act = acts.get(it.activity)
            slot = slots.get(it.slot) if it.slot else None
            if act is None:
                continue
            day = _shift(it.local_date, shift) if it.local_date else (slot.date if slot else None)
            st = it.start_time or (slot.start_time if slot else None)
            et = it.end_time or (slot.end_time if slot else None)
            if day is None or st is None or et is None:
                raise ApiError(422, "invalid_import", f"Itinerary entry for '{act.title}' needs a slot or date/times.")
            db.add(ItineraryItem(trip_id=trip.id, activity_id=act.id, slot_id=slot.id if slot else None,
                                 start_at=local_dt(day, st, trip.timezone).astimezone(timezone.utc),
                                 end_at=local_dt(day, et, trip.timezone).astimezone(timezone.utc),
                                 time_flexible=it.time_flexible, status=it.status, locked=it.locked,
                                 position=it.position, notes=it.notes, override_reason=it.override_reason,
                                 created_by=owner.id, updated_by=owner.id))
        for x in data.scratch:
            act = acts.get(x.activity) if x.activity else None
            if act is None and not x.title.strip():
                continue
            db.add(ScratchItem(trip_id=trip.id, activity_id=act.id if act else None, title=x.title,
                               date=_shift(x.date, shift), start_time=x.start_time, end_time=x.end_time,
                               notes=x.notes, created_by=owner.id, updated_by=owner.id))
    db.flush()
    return trip
