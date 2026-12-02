"""Scratchpad: shared draft blocks on a free-form calendar, separate from the itinerary."""
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response

from .. import schemas as S
from ..db import utcnow
from ..deps import TripWriter, trip_writer
from ..errors import ApiError, not_found, stale
from ..models import Activity, ScratchItem
from ..services.planning import PlanningContext, get_activity
from .planning import place_new_item

router = APIRouter(prefix="/api/trips/{trip_id}/scratch", tags=["scratchpad"])


def _get(w: TripWriter, scratch_id: str) -> ScratchItem:
    x = w.db.get(ScratchItem, scratch_id)
    if x is None or x.trip_id != w.trip.id:
        raise not_found("Draft block not found.")
    return x


def _label(w: TripWriter, x: ScratchItem) -> str:
    if x.activity_id:
        a = w.db.get(Activity, x.activity_id)
        if a:
            return a.title
    return x.title or "draft"


def _check_date(w: TripWriter, x) -> None:
    if not (w.trip.start_date <= x.date <= w.trip.end_date):
        raise ApiError(422, "outside_trip", f"{x.date} is outside the trip dates.")


@router.post("", response_model=S.ScratchOut, status_code=201)
def create(body: S.ScratchCreate, w: TripWriter = Depends(trip_writer("editor"))):
    if body.activity_id:
        get_activity(w.db, w.trip.id, body.activity_id)
    _check_date(w, body)
    x = ScratchItem(trip_id=w.trip.id, **body.model_dump(), created_by=w.user.id, updated_by=w.user.id)
    w.db.add(x)
    w.db.flush()
    w.log("create", "scratch_item", x.id, f"drafted {_label(w, x)} on {x.date:%a %b %d}")
    return w.done(S.ScratchOut.model_validate(x), 201)


@router.patch("/{scratch_id}", response_model=S.ScratchOut)
def update(scratch_id: str, body: S.ScratchUpdate, w: TripWriter = Depends(trip_writer("editor"))):
    x = _get(w, scratch_id)
    if body.expected_revision != x.revision:
        raise stale("scratch_item", S.ScratchOut.model_validate(x), "Someone else changed this draft first.")
    sent = body.model_fields_set - {"expected_revision"}
    if "activity_id" in sent and body.activity_id:
        get_activity(w.db, w.trip.id, body.activity_id)
    for f in sent:
        v = getattr(body, f)
        if v is None and f in ("date", "start_time", "end_time", "title", "notes"):
            raise ApiError(422, "validation_error", f"{f} can't be empty.")
        setattr(x, f, v)
    if x.end_time <= x.start_time:
        raise ApiError(422, "validation_error", "End must be after start.")
    if not x.activity_id and not x.title.strip():
        raise ApiError(422, "validation_error", "Pick an activity or type a title.")
    _check_date(w, x)
    x.revision += 1
    x.updated_by, x.updated_at = w.user.id, utcnow()
    w.log("update", "scratch_item", x.id, f"adjusted draft {_label(w, x)}")
    return w.done(S.ScratchOut.model_validate(x))


@router.delete("/{scratch_id}", status_code=204)
def delete(scratch_id: str, expected_revision: int | None = Query(None), w: TripWriter = Depends(trip_writer("editor"))):
    x = _get(w, scratch_id)
    if expected_revision is not None and expected_revision != x.revision:
        raise stale("scratch_item", S.ScratchOut.model_validate(x), "Someone else changed this draft first.")
    label = _label(w, x)
    w.db.delete(x)
    w.log("delete", "scratch_item", scratch_id, f"removed draft {label}")
    w.done(None)
    return Response(status_code=204)


@router.post("/{scratch_id}/promote", response_model=S.ScratchPromoteOut, status_code=201)
def promote(scratch_id: str, body: S.ScratchPromote, request: Request, w: TripWriter = Depends(trip_writer("editor"))):
    """Copy a draft into the real itinerary, running the normal rule checks (hard rules need an override reason)."""
    x = _get(w, scratch_id)
    created = False
    activity_id = x.activity_id
    if activity_id is None:
        # A free-text draft becomes a new idea first.
        minutes = (x.end_time.hour * 60 + x.end_time.minute) - (x.start_time.hour * 60 + x.start_time.minute)
        a = Activity(trip_id=w.trip.id, title=x.title.strip(), description=x.notes, duration_min_minutes=minutes,
                     duration_max_minutes=minutes, created_by=w.user.id, updated_by=w.user.id)
        w.db.add(a)
        w.db.flush()
        w.log("create", "activity", a.id, f"added activity {a.title} from the scratchpad")
        activity_id, created = a.id, True
    ctx = PlanningContext(w.db, w.trip, request.app.state.weather)
    out = place_new_item(w, ctx, S.ItemCreate(activity_id=activity_id, local_date=x.date, start_time=x.start_time,
                                              end_time=x.end_time, notes=x.notes, override_reason=body.override_reason),
                         summary_prefix="moved draft")
    if not body.keep:
        w.db.delete(x)
    return w.done(S.ScratchPromoteOut(**out.model_dump(), activity_created=created), 201)
