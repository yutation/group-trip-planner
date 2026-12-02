"""ORM -> API model conversion."""
from collections import Counter, defaultdict

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import schemas as S
from ..models import (
    Activity,
    ActivityPreference,
    ChangeLog,
    Comment,
    Constraint,
    ItineraryItem,
    Place,
    ScratchItem,
    Tag,
    TimeSlot,
    Trip,
    TripMembership,
    User,
)
from .defaults import duration_class
from .timeutil import to_local


def user_out(u: User | None) -> S.UserOut | None:
    return S.UserOut(id=u.id, username=u.username, display_name=u.display_name) if u else None


def trip_out(t: Trip) -> S.TripOut:
    return S.TripOut(
        id=t.id, name=t.name, description=t.description, start_date=t.start_date, end_date=t.end_date,
        timezone=t.timezone, base_name=t.base_name, base_lat=t.base_lat, base_lon=t.base_lon,
        travel_modes=t.travel_modes or [], status=t.status, owner_id=t.owner_id, settings=t.settings or {},
        revision=t.revision, details_revision=t.details_revision, created_at=t.created_at, updated_at=t.updated_at,
    )


def place_out(p: Place) -> S.PlaceOut:
    return S.PlaceOut.model_validate(p)


def tag_out(t: Tag) -> S.TagOut:
    return S.TagOut.model_validate(t)


def activity_out(a: Activity, votes: list[ActivityPreference] | None = None, comment_count: int = 0) -> S.ActivityOut:
    return S.ActivityOut(
        id=a.id, title=a.title, description=a.description, place_id=a.place_id, activity_type=a.activity_type,
        duration_min_minutes=a.duration_min_minutes, duration_max_minutes=a.duration_max_minutes,
        duration_class=duration_class(a.duration_min_minutes, a.duration_max_minutes),
        cost_estimate=a.cost_estimate, cost_currency=a.cost_currency, cost_note=a.cost_note, priority=a.priority,
        status=a.status, archived=a.archived, links=a.links or [], photo_url=a.photo_url, source_notes=a.source_notes,
        provenance=a.provenance, min_temp_c=a.min_temp_c, max_temp_c=a.max_temp_c, max_wind_kph=a.max_wind_kph,
        requirements=a.requirements or [], travel_minutes_estimate=a.travel_minutes_estimate,
        hours_policy=a.hours_policy, hours=[S.HoursRuleOut.model_validate(h) for h in a.hours],
        tag_ids=[t.id for t in a.tags],
        votes=[S.VoteOut(user_id=v.user_id, vote=v.vote, favorite=v.favorite, note=v.note) for v in (votes or [])],
        comment_count=comment_count, created_by=a.created_by, updated_by=a.updated_by, revision=a.revision,
        created_at=a.created_at, updated_at=a.updated_at,
    )


def activity_out_loaded(db: Session, a: Activity) -> S.ActivityOut:
    votes = list(db.scalars(select(ActivityPreference).where(ActivityPreference.activity_id == a.id)))
    count = db.scalar(select(func.count()).select_from(Comment).where(Comment.activity_id == a.id)) or 0
    return activity_out(a, votes, count)


def slot_out(s: TimeSlot) -> S.SlotOut:
    return S.SlotOut(
        id=s.id, date=s.date, start_time=s.start_time, end_time=s.end_time, name=s.name, kind=s.kind,
        allowed_distance_classes=s.allowed_distance_classes, max_radius_km=s.max_radius_km,
        weather_override=s.weather_override, weather_override_note=s.weather_override_note,
        weather_override_by=s.weather_override_by, weather_override_at=s.weather_override_at, notes=s.notes,
        is_locked=s.is_locked, revision=s.revision,
    )


def constraint_out(c: Constraint) -> S.ConstraintOut:
    return S.ConstraintOut.model_validate(c)


def item_out(i: ItineraryItem, tz_name: str) -> S.ItemOut:
    ls, le = to_local(i.start_at, tz_name), to_local(i.end_at, tz_name)
    return S.ItemOut(
        id=i.id, activity_id=i.activity_id, slot_id=i.slot_id, start_at=i.start_at, end_at=i.end_at,
        local_date=ls.date(), local_start=ls.time().replace(tzinfo=None), local_end=le.time().replace(tzinfo=None),
        time_flexible=i.time_flexible, status=i.status, locked=i.locked, position=i.position, notes=i.notes,
        override_reason=i.override_reason, override_codes=i.override_codes or [], created_by=i.created_by,
        updated_by=i.updated_by, revision=i.revision, updated_at=i.updated_at,
    )


def comment_out(c: Comment) -> S.CommentOut:
    return S.CommentOut(id=c.id, activity_id=c.activity_id, itinerary_item_id=c.itinerary_item_id,
                        user=user_out(c.user), body=c.body, created_at=c.created_at, edited_at=c.edited_at)


def change_out(c: ChangeLog) -> S.ChangeOut:
    return S.ChangeOut(id=c.id, trip_revision=c.trip_revision, actor=user_out(c.actor), action=c.action,
                       entity_type=c.entity_type, entity_id=c.entity_id, summary=c.summary,
                       undoable=c.undoable and c.undone_by_change is None, undone=c.undone_by_change is not None,
                       created_at=c.created_at)


def members_out(db: Session, trip_id: str) -> list[S.MemberOut]:
    rows = db.scalars(select(TripMembership).where(TripMembership.trip_id == trip_id).order_by(TripMembership.joined_at))
    return [S.MemberOut(user=user_out(m.user), role=m.role, joined_at=m.joined_at) for m in rows]


def snapshot(db: Session, trip: Trip, user: User, role: str) -> S.SnapshotOut:
    tid = trip.id
    votes: dict[str, list] = defaultdict(list)
    for v in db.scalars(select(ActivityPreference).where(ActivityPreference.trip_id == tid)):
        votes[v.activity_id].append(v)
    comment_counts = Counter(
        dict(db.execute(select(Comment.activity_id, func.count()).where(Comment.trip_id == tid, Comment.activity_id.is_not(None))
                        .group_by(Comment.activity_id)).all())
    )
    activities = db.scalars(select(Activity).where(Activity.trip_id == tid).order_by(Activity.created_at, Activity.id)).all()
    return S.SnapshotOut(
        trip=trip_out(trip), role=role, me=user_out(user), members=members_out(db, tid),
        tags=[tag_out(t) for t in db.scalars(select(Tag).where(Tag.trip_id == tid).order_by(Tag.dimension, Tag.label))],
        places=[place_out(p) for p in db.scalars(select(Place).where(Place.trip_id == tid).order_by(Place.name))],
        activities=[activity_out(a, votes.get(a.id), comment_counts.get(a.id, 0)) for a in activities],
        slots=[slot_out(s) for s in db.scalars(select(TimeSlot).where(TimeSlot.trip_id == tid)
                                               .order_by(TimeSlot.date, TimeSlot.start_time))],
        constraints=[constraint_out(c) for c in db.scalars(select(Constraint).where(Constraint.trip_id == tid)
                                                           .order_by(Constraint.created_at))],
        items=[item_out(i, trip.timezone) for i in db.scalars(select(ItineraryItem).where(ItineraryItem.trip_id == tid)
                                                               .order_by(ItineraryItem.start_at, ItineraryItem.position))],
        scratch=[S.ScratchOut.model_validate(x) for x in db.scalars(select(ScratchItem).where(ScratchItem.trip_id == tid)
                                                                     .order_by(ScratchItem.date, ScratchItem.start_time))],
        trip_revision=trip.revision,
    )


def row_dict(obj, exclude: tuple[str, ...] = ()) -> dict:
    """Column values of an ORM row, for change-log before/after snapshots."""
    return {c.key: getattr(obj, c.key) for c in obj.__table__.columns if c.key not in exclude}
