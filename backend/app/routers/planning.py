"""Time slots, weather overrides, constraints, itinerary items, recommendations and forecasts."""
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy import select

from .. import schemas as S
from ..db import utcnow
from ..deps import TripReader, TripWriter, trip_reader, trip_writer
from ..engine.evaluate import CONSTRAINT_KINDS
from ..errors import ApiError, not_found, stale
from ..models import Activity, Constraint, ItineraryItem, TimeSlot
from ..services import serialize as ser
from ..services.planning import (
    PlanningContext,
    check_blocks,
    evaluation_out,
    get_activity,
    resolve_placement,
    sync_activity_status,
)
from ..services.timeutil import to_local
from ..services.undo import item_snapshot

router = APIRouter(prefix="/api/trips/{trip_id}", tags=["planning"])


def _ctx(request: Request, db, trip) -> PlanningContext:
    return PlanningContext(db, trip, request.app.state.weather)


def _slot(w, slot_id: str) -> TimeSlot:
    s = w.db.get(TimeSlot, slot_id)
    if s is None or s.trip_id != w.trip.id:
        raise not_found("Time slot not found.")
    return s


def _check_slot_date(w, d) -> None:
    if not (w.trip.start_date <= d <= w.trip.end_date):
        raise ApiError(422, "outside_trip", f"{d} is outside the trip dates.")


def _when(item: ItineraryItem, slot: TimeSlot | None, tzn: str) -> str:
    ls = to_local(item.start_at, tzn)
    return f"{ls:%a %b %d} {slot.name.lower() if slot else ls.strftime('%H:%M')}"


# ---------- slots ----------

@router.post("/slots", response_model=S.SlotOut, status_code=201)
def create_slot(body: S.SlotCreate, w: TripWriter = Depends(trip_writer("editor"))):
    _check_slot_date(w, body.date)
    s = TimeSlot(trip_id=w.trip.id, **body.model_dump())
    w.db.add(s)
    w.db.flush()
    w.log("create", "slot", s.id, f"added slot {s.name} on {s.date:%a %b %d}")
    return w.done(ser.slot_out(s), 201)


@router.patch("/slots/{slot_id}", response_model=S.SlotOut)
def update_slot(slot_id: str, body: S.SlotUpdate, w: TripWriter = Depends(trip_writer("editor"))):
    s = _slot(w, slot_id)
    if body.expected_revision != s.revision:
        raise stale("slot", ser.slot_out(s))
    for f in body.model_fields_set - {"expected_revision"}:
        v = getattr(body, f)
        if v is None and f in ("date", "start_time", "end_time", "name", "kind", "notes", "is_locked"):
            raise ApiError(422, "validation_error", f"{f} can't be empty.")
        setattr(s, f, v)
    if s.end_time <= s.start_time:
        raise ApiError(422, "validation_error", "Slot must end after it starts.")
    _check_slot_date(w, s.date)
    s.revision += 1
    s.updated_at = utcnow()
    w.log("update", "slot", s.id, f"edited slot {s.name} on {s.date:%a %b %d}")
    return w.done(ser.slot_out(s))


@router.delete("/slots/{slot_id}", status_code=204)
def delete_slot(slot_id: str, w: TripWriter = Depends(trip_writer("editor"))):
    s = _slot(w, slot_id)
    if s.is_locked:
        raise ApiError(409, "slot_locked", "Unlock the slot before deleting it.")
    label = f"{s.name} on {s.date:%a %b %d}"
    w.db.delete(s)  # items keep their times; their slot_id is cleared
    w.log("delete", "slot", slot_id, f"deleted slot {label}")
    w.done(None)
    return Response(status_code=204)


@router.put("/slots/{slot_id}/weather", response_model=S.SlotOut)
def set_weather_override(slot_id: str, body: S.WeatherOverrideIn, w: TripWriter = Depends(trip_writer("editor"))):
    """Set the planning-weather assumption for a slot. Forecast records are never modified."""
    s = _slot(w, slot_id)
    if body.expected_revision != s.revision:
        raise stale("slot", ser.slot_out(s))
    s.weather_override = body.condition
    s.weather_override_note = body.note if body.condition else ""
    s.weather_override_by = w.user.id if body.condition else None
    s.weather_override_at = utcnow() if body.condition else None
    s.revision += 1
    w.log("update", "slot", s.id, f"set planning weather for {s.name} {s.date:%a %b %d} to {body.condition}"
          if body.condition else f"cleared planning weather for {s.name} {s.date:%a %b %d}")
    return w.done(ser.slot_out(s))


# ---------- constraints ----------

@router.get("/constraint-kinds")
def constraint_kinds(r: TripReader = Depends(trip_reader)):
    return [{"kind": k, "description": v} for k, v in CONSTRAINT_KINDS.items()]


@router.post("/constraints", response_model=S.ConstraintOut, status_code=201)
def create_constraint(body: S.ConstraintCreate, w: TripWriter = Depends(trip_writer("editor"))):
    if body.slot_id:
        _slot(w, body.slot_id)
    if body.activity_id:
        get_activity(w.db, w.trip.id, body.activity_id)
    c = Constraint(trip_id=w.trip.id, **body.model_dump(), created_by=w.user.id)
    w.db.add(c)
    w.db.flush()
    w.log("create", "constraint", c.id, f"added {c.strength} rule {c.kind}")
    return w.done(ser.constraint_out(c), 201)


@router.patch("/constraints/{constraint_id}", response_model=S.ConstraintOut)
def update_constraint(constraint_id: str, body: S.ConstraintUpdate, w: TripWriter = Depends(trip_writer("editor"))):
    c = w.db.get(Constraint, constraint_id)
    if c is None or c.trip_id != w.trip.id:
        raise not_found("Rule not found.")
    if body.expected_revision != c.revision:
        raise stale("constraint", ser.constraint_out(c))
    for f in body.model_fields_set - {"expected_revision"}:
        v = getattr(body, f)
        if v is None and f != "value":
            raise ApiError(422, "validation_error", f"{f} can't be empty.")
        setattr(c, f, v)
    c.revision += 1
    c.updated_at = utcnow()
    w.log("update", "constraint", c.id, f"edited rule {c.kind}")
    return w.done(ser.constraint_out(c))


@router.delete("/constraints/{constraint_id}", status_code=204)
def delete_constraint(constraint_id: str, w: TripWriter = Depends(trip_writer("editor"))):
    c = w.db.get(Constraint, constraint_id)
    if c is None or c.trip_id != w.trip.id:
        raise not_found("Rule not found.")
    kind = c.kind
    w.db.delete(c)
    w.log("delete", "constraint", constraint_id, f"deleted rule {kind}")
    w.done(None)
    return Response(status_code=204)


# ---------- itinerary ----------

@router.post("/itinerary/validate", response_model=S.EvaluationOut)
def validate_placement(body: S.ItemValidate, request: Request, r: TripReader = Depends(trip_reader)):
    """Dry run: evaluate a proposed placement without saving it."""
    ctx = _ctx(request, r.db, r.trip)
    activity = ctx.activities.get(body.activity_id)
    if activity is None:
        raise not_found("Activity not found.")
    existing = ctx.items.get(body.item_id) if body.item_id else None
    slot, start, end = resolve_placement(ctx, activity, body, existing)
    ev = ctx.evaluate(activity.id, start, end, slot, exclude_item_id=existing.id if existing else None)
    return evaluation_out(ev, r.trip.timezone)


def place_new_item(w: TripWriter, ctx: PlanningContext, body: S.ItemCreate, summary_prefix: str = "scheduled") -> S.ItemMutationOut:
    """Validate and insert an itinerary item (shared by the itinerary and scratchpad endpoints)."""
    activity = ctx.activities.get(body.activity_id)
    if activity is None:
        raise not_found("Activity not found.")
    if activity.archived:
        raise ApiError(422, "activity_archived", "Restore this activity before scheduling it.")
    slot, start, end = resolve_placement(ctx, activity, body)
    ev = ctx.evaluate(activity.id, start, end, slot)
    overridden = check_blocks(ev, body.override_reason)
    item = ItineraryItem(trip_id=w.trip.id, activity_id=activity.id, slot_id=slot.id if slot else None,
                         start_at=start, end_at=end, time_flexible=body.time_flexible, locked=body.locked,
                         notes=body.notes, override_reason=body.override_reason if overridden else "",
                         override_codes=overridden, created_by=w.user.id, updated_by=w.user.id,
                         position=len([i for i in ctx.items.values() if i.slot_id == (slot.id if slot else None)]))
    w.db.add(item)
    w.db.flush()
    sync_activity_status(w.db, activity)
    w.log("create", "itinerary_item", item.id,
          f"{summary_prefix} {activity.title} for {_when(item, slot, w.trip.timezone)}{' (override)' if overridden else ''}",
          after=item_snapshot(item), undoable=True)
    return S.ItemMutationOut(item=ser.item_out(item, w.trip.timezone), evaluation=evaluation_out(ev, w.trip.timezone),
                             trip_revision=w.trip.revision)


@router.post("/itinerary", response_model=S.ItemMutationOut, status_code=201)
def create_item(body: S.ItemCreate, request: Request, w: TripWriter = Depends(trip_writer("editor"))):
    return w.done(place_new_item(w, _ctx(request, w.db, w.trip), body), 201)


@router.patch("/itinerary/{item_id}", response_model=S.ItemMutationOut)
def update_item(item_id: str, body: S.ItemUpdate, request: Request, w: TripWriter = Depends(trip_writer("editor"))):
    ctx = _ctx(request, w.db, w.trip)
    item = ctx.items.get(item_id)
    if item is None:
        raise not_found("Itinerary item not found.")
    if body.expected_revision != item.revision:
        raise stale("itinerary_item", ser.item_out(item, w.trip.timezone),
                    "Someone else changed this item first. Your change was not saved.")
    sent = body.model_fields_set - {"expected_revision"}
    moving = bool(sent & {"slot_id", "local_date", "start_time", "end_time"})
    if moving and item.locked and body.locked is not False:
        raise ApiError(409, "item_locked", "This item is locked. Unlock it before moving it.")
    activity = ctx.activities[item.activity_id]
    before = item_snapshot(item)

    ev = None
    if moving:
        slot, start, end = resolve_placement(ctx, activity, body, item)
        ev = ctx.evaluate(activity.id, start, end, slot, exclude_item_id=item.id)
        reason = body.override_reason if "override_reason" in sent and body.override_reason else ""
        overridden = check_blocks(ev, reason, item.override_codes if not reason else None)
        item.slot_id, item.start_at, item.end_at = (slot.id if slot else None), start, end
        item.override_codes = overridden
        item.override_reason = (reason or item.override_reason) if overridden else ""
    for f in sent & {"notes", "status", "locked", "time_flexible", "position"}:
        v = getattr(body, f)
        if v is None:
            raise ApiError(422, "validation_error", f"{f} can't be empty.")
        setattr(item, f, v)
    if "override_reason" in sent and not moving:
        item.override_reason = body.override_reason or ""
    item.revision += 1
    item.updated_by, item.updated_at = w.user.id, utcnow()
    w.db.flush()
    sync_activity_status(w.db, activity)

    slot = ctx.slots.get(item.slot_id) if item.slot_id else None
    if moving:
        action, summary = "move", f"moved {activity.title} to {_when(item, slot, w.trip.timezone)}"
    elif sent == {"locked"}:
        action, summary = "lock", f"{'locked' if item.locked else 'unlocked'} {activity.title}"
    else:
        action, summary = "update", f"edited {activity.title} ({', '.join(sorted(sent))})"
    w.log(action, "itinerary_item", item.id, summary, before=before, after=item_snapshot(item), undoable=True)
    if ev is None:
        ev = ctx.evaluate(activity.id, item.start_at, item.end_at, slot, exclude_item_id=item.id)
    out = S.ItemMutationOut(item=ser.item_out(item, w.trip.timezone), evaluation=evaluation_out(ev, w.trip.timezone),
                            trip_revision=w.trip.revision)
    return w.done(out)


@router.delete("/itinerary/{item_id}", response_model=S.ItemMutationOut)
def delete_item(item_id: str, expected_revision: int = Query(...), w: TripWriter = Depends(trip_writer("editor"))):
    item = w.db.get(ItineraryItem, item_id)
    if item is None or item.trip_id != w.trip.id:
        raise not_found("Itinerary item not found.")
    if expected_revision != item.revision:
        raise stale("itinerary_item", ser.item_out(item, w.trip.timezone))
    if item.locked:
        raise ApiError(409, "item_locked", "This item is locked. Unlock it before removing it.")
    activity = w.db.get(Activity, item.activity_id)
    before = item_snapshot(item)
    w.db.delete(item)
    w.db.flush()
    sync_activity_status(w.db, activity)
    w.log("delete", "itinerary_item", item_id, f"removed {activity.title} from the itinerary", before=before, undoable=True)
    return w.done(S.ItemMutationOut(item=None, evaluation=None, trip_revision=w.trip.revision))


@router.post("/itinerary/{item_id}/duplicate", response_model=S.ItemMutationOut, status_code=201)
def duplicate_item(item_id: str, request: Request, w: TripWriter = Depends(trip_writer("editor"))):
    ctx = _ctx(request, w.db, w.trip)
    src = ctx.items.get(item_id)
    if src is None:
        raise not_found("Itinerary item not found.")
    activity = ctx.activities[src.activity_id]
    # Place the copy right after the original.
    length = src.end_at - src.start_at
    item = ItineraryItem(trip_id=w.trip.id, activity_id=src.activity_id, slot_id=src.slot_id, start_at=src.end_at,
                         end_at=src.end_at + length, time_flexible=src.time_flexible, notes=src.notes,
                         created_by=w.user.id, updated_by=w.user.id, position=src.position + 1)
    loc_day = to_local(item.start_at, w.trip.timezone).date()
    if not (w.trip.start_date <= loc_day <= w.trip.end_date):
        raise ApiError(422, "outside_trip", "The copy would fall outside the trip dates.")
    ev = ctx.evaluate(activity.id, item.start_at, item.end_at, ctx.slots.get(src.slot_id) if src.slot_id else None)
    w.db.add(item)
    w.db.flush()
    w.log("create", "itinerary_item", item.id, f"duplicated {activity.title}", after=item_snapshot(item), undoable=True)
    out = S.ItemMutationOut(item=ser.item_out(item, w.trip.timezone), evaluation=evaluation_out(ev, w.trip.timezone),
                            trip_revision=w.trip.revision)
    return w.done(out, 201)


@router.get("/itinerary/evaluation", response_model=list[S.ItemEvaluationOut])
def evaluate_itinerary(request: Request, r: TripReader = Depends(trip_reader)):
    """Re-check every item against current rules, hours and weather. Read-only: nothing is moved."""
    ctx = _ctx(request, r.db, r.trip)
    out = []
    for item_id, ev in ctx.evaluate_items().items():
        item = ctx.items[item_id]
        reasons = [S.ReasonOut(**x.as_dict()) for x in ev.reasons if x.severity in ("block", "warn")]
        status = ev.status
        if status == "blocked" and set(ev.block_codes) <= set(item.override_codes or []):
            status = "overridden"
        out.append(S.ItemEvaluationOut(item_id=item_id, status=status, reasons=reasons))
    return out


# ---------- recommendations ----------

@router.get("/slots/{slot_id}/recommendations", response_model=S.RecommendationsOut)
def recommendations(slot_id: str, request: Request, r: TripReader = Depends(trip_reader),
                    include_blocked: bool = True, limit: int = Query(100, ge=1, le=500)):
    ctx = _ctx(request, r.db, r.trip)
    slot = ctx.slots.get(slot_id)
    if slot is None:
        raise not_found("Time slot not found.")
    evs = ctx.recommendations(slot)
    if not include_blocked:
        evs = [e for e in evs if e.status != "blocked"]
    from ..engine.evaluate import normalized_weights
    return S.RecommendationsOut(slot_id=slot.id, weather=ctx.slot_weather_summary(slot),
                                weights=normalized_weights(ctx.trip_facts.weights),
                                results=[evaluation_out(e, r.trip.timezone) for e in evs[:limit]])


@router.get("/activities/{activity_id}/slot-fit")
def activity_slot_fit(activity_id: str, request: Request, r: TripReader = Depends(trip_reader)):
    """How one activity fits each slot — used to offer alternative slots side by side."""
    ctx = _ctx(request, r.db, r.trip)
    if activity_id not in ctx.activities:
        raise not_found("Activity not found.")
    out = []
    for slot in sorted(ctx.slots.values(), key=lambda s: (s.date, s.start_time)):
        from ..engine.evaluate import recommend_for_slot
        from ..services.planning import slot_facts
        sf = slot_facts(slot, r.trip)
        ev = recommend_for_slot(ctx.trip_facts, sf, [ctx.afacts(activity_id)],
                                lambda af: ctx.weather_for(af.id, sf.start, sf.end, slot),
                                ctx.constraints, ctx.placed(), set())[0]
        out.append({"slot_id": slot.id, **evaluation_out(ev, r.trip.timezone).model_dump(mode="json")})
    return out


# ---------- weather ----------

@router.get("/weather")
def weather(request: Request, r: TripReader = Depends(trip_reader)):
    ctx = _ctx(request, r.db, r.trip)
    svc = request.app.state.weather
    provider = svc.provider_for(r.trip)
    slots = sorted(ctx.slots.values(), key=lambda s: (s.date, s.start_time))
    return {
        "provider": {"name": provider.name, "label": provider.label, "url": provider.url} if provider else None,
        "last_error": svc.last_error,
        "slots": [ctx.slot_weather_summary(s) for s in slots],
        "fetched_at": max((row.fetched_at for row in ctx.weather.rows.values()), default=None),
    }


@router.post("/weather/refresh")
def refresh_weather(request: Request, force: bool = False, r: TripReader = Depends(trip_reader)):
    if r.role == "viewer" and force:
        raise ApiError(403, "forbidden", "Viewers can't force a forecast refresh.")
    from ..deps import check_csrf
    check_csrf(request)
    svc = request.app.state.weather
    acts = list(PlanningContext(r.db, r.trip, svc).activities.values())
    r.db.rollback()  # don't hold a read transaction during network calls
    result = svc.refresh(request.app.state.db.WriteSession, r.trip, acts, force=force)
    if result.get("fetched"):
        request.app.state.hub.publish(r.trip.id, {"type": "weather", "trip_id": r.trip.id, "at": utcnow().isoformat()})
    return result
