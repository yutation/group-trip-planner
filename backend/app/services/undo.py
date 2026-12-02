"""Undo for itinerary item changes and activity field edits, guarded by revisions."""
from datetime import date, datetime

from sqlalchemy import select

from ..deps import TripWriter
from ..errors import ApiError
from ..models import Activity, ChangeLog, ItineraryItem, Tag
from .planning import sync_activity_status
from .serialize import row_dict

ITEM_FIELDS = ("slot_id", "start_at", "end_at", "time_flexible", "status", "locked", "position", "notes",
               "override_reason", "override_codes")
ACTIVITY_FIELDS = ("title", "description", "place_id", "activity_type", "duration_min_minutes", "duration_max_minutes",
                   "cost_estimate", "cost_currency", "cost_note", "priority", "status", "archived", "links", "photo_url",
                   "source_notes", "provenance", "min_temp_c", "max_temp_c", "max_wind_kph", "requirements",
                   "travel_minutes_estimate", "hours_policy")


def _dt(v):
    return datetime.fromisoformat(v) if isinstance(v, str) else v


def item_snapshot(item: ItineraryItem) -> dict:
    return row_dict(item)


def activity_snapshot(a: Activity) -> dict:
    d = row_dict(a)
    d["tag_ids"] = [t.id for t in a.tags]
    return d


def _conflict(msg: str) -> ApiError:
    return ApiError(409, "undo_conflict", msg)


def undo(w: TripWriter, change: ChangeLog) -> ChangeLog:
    db = w.db
    if not change.undoable:
        raise ApiError(409, "not_undoable", "That change can't be undone.")
    if change.undone_by_change is not None:
        raise ApiError(409, "already_undone", "That change was already undone.")

    if change.entity_type == "itinerary_item":
        item = db.get(ItineraryItem, change.entity_id)
        if change.action == "create":
            if item is None:
                raise _conflict("That item no longer exists.")
            if item.revision != change.after.get("revision"):
                raise _conflict("Someone changed this item afterwards, so it can't be undone automatically.")
            activity = db.get(Activity, item.activity_id)
            before = item_snapshot(item)
            db.delete(item)
            db.flush()
            if activity:
                sync_activity_status(db, activity)
            entry = w.log("delete", "itinerary_item", change.entity_id, f"undid adding {activity.title if activity else 'item'}",
                          before=before)
        elif change.action == "delete":
            if item is not None:
                raise _conflict("That item already exists again.")
            b = change.before
            activity = db.get(Activity, b["activity_id"])
            if activity is None:
                raise _conflict("Its activity was deleted.")
            item = ItineraryItem(id=b["id"], trip_id=w.trip.id, activity_id=b["activity_id"], slot_id=b.get("slot_id"),
                                 start_at=_dt(b["start_at"]), end_at=_dt(b["end_at"]), time_flexible=b["time_flexible"],
                                 status=b["status"], locked=b["locked"], position=b["position"], notes=b["notes"],
                                 override_reason=b["override_reason"], override_codes=b.get("override_codes") or [],
                                 created_by=b.get("created_by"), updated_by=w.user.id, revision=b["revision"] + 1)
            db.add(item)
            db.flush()
            sync_activity_status(db, activity)
            entry = w.log("create", "itinerary_item", item.id, f"undid removing {activity.title}", after=item_snapshot(item))
        else:
            if item is None:
                raise _conflict("That item no longer exists.")
            if item.revision != change.after.get("revision"):
                raise _conflict("Someone changed this item afterwards, so it can't be undone automatically.")
            before = item_snapshot(item)
            for f in ITEM_FIELDS:
                if f in change.before:
                    v = change.before[f]
                    setattr(item, f, _dt(v) if f in ("start_at", "end_at") else v)
            item.revision += 1
            item.updated_by = w.user.id
            activity = db.get(Activity, item.activity_id)
            if activity:
                sync_activity_status(db, activity)
            entry = w.log("update", "itinerary_item", item.id, f"undid change to {activity.title if activity else 'item'}",
                          before=before, after=item_snapshot(item))
    elif change.entity_type == "activity" and change.action == "update":
        a = db.get(Activity, change.entity_id)
        if a is None:
            raise _conflict("That activity no longer exists.")
        if a.revision != change.after.get("revision"):
            raise _conflict("Someone changed this activity afterwards, so it can't be undone automatically.")
        before = activity_snapshot(a)
        for f in ACTIVITY_FIELDS:
            if f in change.before:
                setattr(a, f, change.before[f])
        if "tag_ids" in change.before:
            a.tags = list(db.scalars(select(Tag).where(Tag.trip_id == w.trip.id, Tag.id.in_(change.before["tag_ids"]))))
        a.revision += 1
        a.updated_by = w.user.id
        entry = w.log("update", "activity", a.id, f"undid edit to {a.title}", before=before, after=activity_snapshot(a))
    else:
        raise ApiError(409, "not_undoable", "That change can't be undone.")

    db.flush()
    change.undone_by_change = entry.id
    return entry
