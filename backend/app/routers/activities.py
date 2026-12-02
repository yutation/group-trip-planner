"""Activities, opening hours, votes, places, tags and comments."""
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import select

from .. import schemas as S
from ..db import utcnow
from ..deps import TripReader, TripWriter, trip_reader, trip_writer
from ..errors import ApiError, not_found, stale
from ..models import Activity, ActivityPreference, Comment, ItineraryItem, OpeningHours, Place, Tag
from ..services import serialize as ser
from ..services.defaults import STRUCTURED_DIMENSIONS
from ..services.planning import get_activity
from ..services.undo import activity_snapshot

router = APIRouter(prefix="/api/trips/{trip_id}", tags=["activities"])

LINK_FIELDS = ("links",)


def _tags(w: TripWriter, ids: list[str]) -> list[Tag]:
    tags = list(w.db.scalars(select(Tag).where(Tag.trip_id == w.trip.id, Tag.id.in_(ids)))) if ids else []
    if len(tags) != len(set(ids)):
        raise ApiError(422, "validation_error", "Unknown tag in tag_ids.")
    return tags


def _check_place(w: TripWriter, place_id: str | None) -> None:
    if place_id is not None:
        p = w.db.get(Place, place_id)
        if p is None or p.trip_id != w.trip.id:
            raise ApiError(422, "validation_error", "Unknown place_id.")


# ---------- activities ----------

@router.post("/activities", response_model=S.ActivityOut, status_code=201)
def create_activity(body: S.ActivityCreate, w: TripWriter = Depends(trip_writer("editor"))):
    _check_place(w, body.place_id)
    data = body.model_dump(exclude={"tag_ids", "links"})
    a = Activity(trip_id=w.trip.id, **data, links=[l.as_json() for l in body.links],
                 created_by=w.user.id, updated_by=w.user.id)
    a.tags = _tags(w, body.tag_ids)
    w.db.add(a)
    w.db.flush()
    w.log("create", "activity", a.id, f"added activity {a.title}")
    return w.done(ser.activity_out(a), 201)


@router.patch("/activities/{activity_id}", response_model=S.ActivityOut)
def update_activity(activity_id: str, body: S.ActivityUpdate, w: TripWriter = Depends(trip_writer("editor"))):
    a = get_activity(w.db, w.trip.id, activity_id)
    if body.expected_revision != a.revision:
        raise stale("activity", ser.activity_out_loaded(w.db, a))
    before = activity_snapshot(a)
    sent = body.model_fields_set - {"expected_revision"}
    if "place_id" in sent:
        _check_place(w, body.place_id)
    for f in sent:
        v = getattr(body, f)
        if f == "tag_ids":
            a.tags = _tags(w, v or [])
        elif f == "links":
            a.links = [l.as_json() for l in (v or [])]
        elif f in ("requirements",):
            setattr(a, f, v or [])
        elif v is None and f in ("title", "activity_type", "priority", "status", "archived", "hours_policy",
                                  "cost_currency", "description", "cost_note", "photo_url", "source_notes", "provenance"):
            raise ApiError(422, "validation_error", f"{f} can't be empty.")
        else:
            setattr(a, f, v)
    if (a.duration_min_minutes is not None and a.duration_max_minutes is not None
            and a.duration_max_minutes < a.duration_min_minutes):
        raise ApiError(422, "validation_error", "Maximum duration is less than minimum duration.")
    a.revision += 1
    a.updated_by, a.updated_at = w.user.id, utcnow()
    summary = f"edited {a.title}" if sent - {"archived"} else (f"archived {a.title}" if a.archived else f"restored {a.title}")
    w.log("update", "activity", a.id, summary, before=before, after=activity_snapshot(a), undoable=True)
    return w.done(ser.activity_out_loaded(w.db, a))


@router.delete("/activities/{activity_id}", status_code=204)
def delete_activity(activity_id: str, expected_revision: int = Query(...), w: TripWriter = Depends(trip_writer("editor"))):
    a = get_activity(w.db, w.trip.id, activity_id)
    if expected_revision != a.revision:
        raise stale("activity", ser.activity_out_loaded(w.db, a))
    locked = w.db.scalar(select(ItineraryItem.id).where(ItineraryItem.activity_id == a.id, ItineraryItem.locked.is_(True)))
    if locked:
        raise ApiError(409, "item_locked", "This activity has a locked itinerary item. Unlock it first.")
    title = a.title
    w.db.delete(a)
    w.log("delete", "activity", activity_id, f"deleted activity {title}")
    w.done(None)
    return Response(status_code=204)


@router.put("/activities/{activity_id}/hours", response_model=S.ActivityOut)
def replace_hours(activity_id: str, body: S.HoursReplace, w: TripWriter = Depends(trip_writer("editor"))):
    a = get_activity(w.db, w.trip.id, activity_id)
    if body.expected_revision != a.revision:
        raise stale("activity", ser.activity_out_loaded(w.db, a))
    a.hours_policy = body.hours_policy
    a.hours = [OpeningHours(trip_id=w.trip.id, position=n, **r.model_dump()) for n, r in enumerate(body.rules)]
    a.revision += 1
    a.updated_by, a.updated_at = w.user.id, utcnow()
    w.log("update", "activity", a.id, f"updated opening hours for {a.title}")
    w.db.flush()
    return w.done(ser.activity_out_loaded(w.db, a))


@router.put("/activities/{activity_id}/vote", response_model=S.ActivityOut)
def vote(activity_id: str, body: S.VoteIn, w: TripWriter = Depends(trip_writer("viewer"))):
    a = get_activity(w.db, w.trip.id, activity_id)
    pref = w.db.scalar(select(ActivityPreference).where(ActivityPreference.activity_id == a.id,
                                                        ActivityPreference.user_id == w.user.id))
    if pref is None:
        pref = ActivityPreference(trip_id=w.trip.id, activity_id=a.id, user_id=w.user.id)
        w.db.add(pref)
    for f in body.model_fields_set:
        v = getattr(body, f)
        if v is not None:
            setattr(pref, f, v)
    pref.updated_at = utcnow()
    w.db.flush()
    what = f"voted {pref.vote}" if "vote" in body.model_fields_set else "updated a favorite"
    w.log("vote", "activity", a.id, f"{what} on {a.title}")
    return w.done(ser.activity_out_loaded(w.db, a))


# ---------- places ----------

@router.post("/places", response_model=S.PlaceOut, status_code=201)
def create_place(body: S.PlaceIn, w: TripWriter = Depends(trip_writer("editor"))):
    p = Place(trip_id=w.trip.id, **body.model_dump(exclude={"links"}), links=[l.as_json() for l in body.links])
    w.db.add(p)
    w.db.flush()
    w.log("create", "place", p.id, f"added place {p.name}")
    return w.done(ser.place_out(p), 201)


@router.patch("/places/{place_id}", response_model=S.PlaceOut)
def update_place(place_id: str, body: S.PlaceUpdate, w: TripWriter = Depends(trip_writer("editor"))):
    p = w.db.get(Place, place_id)
    if p is None or p.trip_id != w.trip.id:
        raise not_found("Place not found.")
    if body.expected_revision != p.revision:
        raise stale("place", ser.place_out(p))
    for f in body.model_fields_set - {"expected_revision"}:
        v = getattr(body, f)
        if f == "links":
            p.links = [l.as_json() for l in (v or [])]
        elif v is None and f in ("name", "address", "notes", "coord_precision"):
            raise ApiError(422, "validation_error", f"{f} can't be empty.")
        else:
            setattr(p, f, v)
    p.revision += 1
    p.updated_at = utcnow()
    w.log("update", "place", p.id, f"edited place {p.name}")
    return w.done(ser.place_out(p))


@router.delete("/places/{place_id}", status_code=204)
def delete_place(place_id: str, w: TripWriter = Depends(trip_writer("editor"))):
    p = w.db.get(Place, place_id)
    if p is None or p.trip_id != w.trip.id:
        raise not_found("Place not found.")
    name = p.name
    w.db.delete(p)
    w.log("delete", "place", place_id, f"deleted place {name}")
    w.done(None)
    return Response(status_code=204)


# ---------- tags ----------

@router.post("/tags", response_model=S.TagOut, status_code=201)
def create_tag(body: S.TagIn, w: TripWriter = Depends(trip_writer("editor"))):
    if w.db.scalar(select(Tag).where(Tag.trip_id == w.trip.id, Tag.dimension == body.dimension, Tag.value == body.value)):
        raise ApiError(409, "duplicate", "That tag already exists.")
    t = Tag(trip_id=w.trip.id, dimension=body.dimension, value=body.value, label=body.label or body.value, color=body.color)
    w.db.add(t)
    w.db.flush()
    w.log("create", "tag", t.id, f"added tag {t.label}")
    return w.done(ser.tag_out(t), 201)


@router.patch("/tags/{tag_id}", response_model=S.TagOut)
def update_tag(tag_id: str, body: S.TagUpdate, w: TripWriter = Depends(trip_writer("editor"))):
    t = w.db.get(Tag, tag_id)
    if t is None or t.trip_id != w.trip.id:
        raise not_found("Tag not found.")
    for f in body.model_fields_set:
        if getattr(body, f) is not None:
            setattr(t, f, getattr(body, f))
    w.log("update", "tag", t.id, f"edited tag {t.label}")
    return w.done(ser.tag_out(t))


@router.delete("/tags/{tag_id}", status_code=204)
def delete_tag(tag_id: str, w: TripWriter = Depends(trip_writer("editor"))):
    t = w.db.get(Tag, tag_id)
    if t is None or t.trip_id != w.trip.id:
        raise not_found("Tag not found.")
    if t.dimension in STRUCTURED_DIMENSIONS and t.dimension != "category":
        raise ApiError(409, "protected_tag", "Built-in planning tags can be renamed but not deleted.")
    label = t.label
    w.db.delete(t)
    w.log("delete", "tag", tag_id, f"deleted tag {label}")
    w.done(None)
    return Response(status_code=204)


# ---------- comments ----------

@router.get("/comments", response_model=list[S.CommentOut])
def list_comments(r: TripReader = Depends(trip_reader), activity_id: str | None = None,
                  itinerary_item_id: str | None = None, limit: int = Query(200, ge=1, le=500)):
    q = select(Comment).where(Comment.trip_id == r.trip.id)
    if activity_id:
        q = q.where(Comment.activity_id == activity_id)
    if itinerary_item_id:
        q = q.where(Comment.itinerary_item_id == itinerary_item_id)
    return [ser.comment_out(c) for c in r.db.scalars(q.order_by(Comment.created_at).limit(limit))]


@router.post("/comments", response_model=S.CommentOut, status_code=201)
def create_comment(body: S.CommentIn, w: TripWriter = Depends(trip_writer("viewer"))):
    if body.activity_id:
        target = get_activity(w.db, w.trip.id, body.activity_id).title
    else:
        item = w.db.get(ItineraryItem, body.itinerary_item_id)
        if item is None or item.trip_id != w.trip.id:
            raise not_found("Itinerary item not found.")
        target = get_activity(w.db, w.trip.id, item.activity_id).title
    c = Comment(trip_id=w.trip.id, activity_id=body.activity_id, itinerary_item_id=body.itinerary_item_id,
                user_id=w.user.id, body=body.body, created_at=utcnow())
    w.db.add(c)
    w.db.flush()
    w.db.refresh(c)
    w.log("comment", "comment", c.id, f"commented on {target}")
    w.extra_events.append({"type": "comment", "trip_id": w.trip.id, "activity_id": c.activity_id,
                           "itinerary_item_id": c.itinerary_item_id, "comment_id": c.id})
    return w.done(ser.comment_out(c), 201)


@router.patch("/comments/{comment_id}", response_model=S.CommentOut)
def edit_comment(comment_id: str, body: S.CommentUpdate, w: TripWriter = Depends(trip_writer("viewer"))):
    c = w.db.get(Comment, comment_id)
    if c is None or c.trip_id != w.trip.id:
        raise not_found("Comment not found.")
    if c.user_id != w.user.id:
        raise ApiError(403, "forbidden", "You can only edit your own comments.")
    c.body, c.edited_at = body.body, utcnow()
    w.log("update", "comment", c.id, "edited a comment")
    return w.done(ser.comment_out(c))


@router.delete("/comments/{comment_id}", status_code=204)
def delete_comment(comment_id: str, w: TripWriter = Depends(trip_writer("viewer"))):
    c = w.db.get(Comment, comment_id)
    if c is None or c.trip_id != w.trip.id:
        raise not_found("Comment not found.")
    if c.user_id != w.user.id and w.role != "owner":
        raise ApiError(403, "forbidden", "You can only delete your own comments.")
    w.db.delete(c)
    w.log("delete", "comment", comment_id, "deleted a comment")
    w.done(None)
    return Response(status_code=204)
