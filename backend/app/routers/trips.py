"""Trips: list/create/import, snapshot, settings, clone, delete, members, invites, export, change log, undo."""
import csv
import io
import json
from datetime import timedelta

from fastapi import APIRouter, Body, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import schemas as S
from ..config import get_settings
from ..db import utcnow
from ..deps import (
    TripReader,
    TripWriter,
    current_user,
    get_read_db,
    get_write_db,
    trip_reader,
    trip_writer,
)
from ..errors import ApiError, not_found
from ..models import Activity, ChangeLog, Invite, Trip, TripMembership, User
from ..security import hash_token, new_token
from ..services import serialize as ser
from ..services.defaults import duration_class
from ..services.trips import create_trip, export_trip, import_trip
from ..services.undo import undo

router = APIRouter(prefix="/api/trips", tags=["trips"])


@router.get("", response_model=list[S.TripSummary])
def list_trips(user: User = Depends(current_user), db: Session = Depends(get_read_db)):
    counts = dict(db.execute(select(TripMembership.trip_id, func.count()).group_by(TripMembership.trip_id)).all())
    rows = db.execute(select(Trip, TripMembership.role).join(TripMembership, TripMembership.trip_id == Trip.id)
                      .where(TripMembership.user_id == user.id).order_by(Trip.start_date.desc())).all()
    return [S.TripSummary(id=t.id, name=t.name, description=t.description, start_date=t.start_date, end_date=t.end_date,
                          timezone=t.timezone, status=t.status, base_name=t.base_name, role=role,
                          member_count=counts.get(t.id, 1), updated_at=t.updated_at) for t, role in rows]


@router.post("", response_model=S.TripOut, status_code=201)
def create(body: S.TripCreate, user: User = Depends(current_user), db: Session = Depends(get_write_db)):
    trip = create_trip(db, user, body)
    db.commit()
    return ser.trip_out(trip)


@router.post("/import", response_model=S.TripOut, status_code=201)
def import_json(raw: dict = Body(...), name: str | None = Query(None, max_length=120),
                user: User = Depends(current_user), db: Session = Depends(get_write_db)):
    trip = import_trip(db, user, raw, name=name)
    db.commit()
    return ser.trip_out(trip)


@router.get("/{trip_id}", response_model=S.SnapshotOut)
@router.get("/{trip_id}/snapshot", response_model=S.SnapshotOut)
def snapshot(r: TripReader = Depends(trip_reader)):
    """Full authoritative state of the trip. Clients re-fetch this after reconnecting."""
    return ser.snapshot(r.db, r.trip, r.user, r.role)


@router.patch("/{trip_id}", response_model=S.TripOut)
def update_trip(body: S.TripUpdate, w: TripWriter = Depends(trip_writer("editor"))):
    t = w.trip
    if body.expected_revision != t.details_revision:
        raise ApiError(409, "stale_revision", "Trip details were changed by someone else.",
                       {"entity_type": "trip", "current": ser.trip_out(t)})
    sent = body.model_fields_set - {"expected_revision"}
    if "status" in sent:
        w.require("owner")
    before = ser.trip_out(t).model_dump(mode="json")
    for f in sent:
        v = getattr(body, f)
        if f == "settings":
            t.settings = v.model_dump(mode="json")
        elif f == "timezone":
            S.TripBase._tz(v)
            t.timezone = v
        else:
            setattr(t, f, v)
    if t.end_date < t.start_date:
        raise ApiError(422, "validation_error", "end_date is before start_date")
    t.details_revision += 1
    w.log("update", "trip", t.id, f"updated trip {', '.join(sorted(sent)) or 'details'}", before=before,
          after=ser.trip_out(t).model_dump(mode="json"))
    return w.done(ser.trip_out(t))


@router.delete("/{trip_id}", status_code=204)
def delete_trip(body: S.TripDelete, request: Request, w: TripWriter = Depends(trip_writer("owner"))):
    if body.confirm_name.strip() != w.trip.name:
        raise ApiError(422, "confirm_mismatch", "Type the trip name exactly to confirm deletion.")
    trip_id = w.trip.id
    w.db.delete(w.trip)
    w.db.commit()
    hub = request.app.state.hub
    if hub.loop:
        import asyncio
        asyncio.run_coroutine_threadsafe(hub.disconnect_trip(trip_id, 4404, "trip deleted"), hub.loop)
    return Response(status_code=204)


@router.post("/{trip_id}/clone", response_model=S.TripOut, status_code=201)
def clone_trip(trip_id: str, body: S.TripClone, r: TripReader = Depends(trip_reader),
               db: Session = Depends(get_write_db)):
    data = export_trip(r.db, r.trip)  # invites, members, votes and comments are never copied
    user = db.get(User, r.user.id)
    trip = import_trip(db, user, data, name=body.name, start_date=body.start_date,
                       include_activities=body.include_activities, include_itinerary=body.include_itinerary)
    db.commit()
    return ser.trip_out(trip)


@router.get("/{trip_id}/export")
def export_json(r: TripReader = Depends(trip_reader)):
    data = export_trip(r.db, r.trip)
    fname = "".join(c if c.isalnum() else "_" for c in r.trip.name)[:60] or "trip"
    return Response(json.dumps(data, indent=2, ensure_ascii=False), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{fname}.json"'})


@router.get("/{trip_id}/export/activities.csv")
def export_csv(r: TripReader = Depends(trip_reader)):
    buf = io.StringIO()
    wr = csv.writer(buf)
    wr.writerow(["title", "status", "priority", "type", "duration_min", "duration_max", "duration_class", "tags",
                 "place", "address", "hours_policy", "cost_estimate", "currency", "provenance", "description"])
    acts = r.db.scalars(select(Activity).where(Activity.trip_id == r.trip.id).order_by(Activity.title))
    for a in acts:
        row = [a.title, a.status, a.priority, a.activity_type, a.duration_min_minutes, a.duration_max_minutes,
               duration_class(a.duration_min_minutes, a.duration_max_minutes),
               "; ".join(f"{t.dimension}:{t.value}" for t in a.tags), a.place.name if a.place else "",
               a.place.address if a.place else "", a.hours_policy, a.cost_estimate, a.cost_currency, a.provenance,
               a.description]
        # Neutralize spreadsheet formula injection.
        wr.writerow(["'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@") else v for v in row])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="activities.csv"'})


# ---------- members ----------

@router.get("/{trip_id}/members", response_model=list[S.MemberOut])
def members(r: TripReader = Depends(trip_reader)):
    return ser.members_out(r.db, r.trip.id)


def _owner_count(db: Session, trip_id: str) -> int:
    return db.scalar(select(func.count()).select_from(TripMembership)
                     .where(TripMembership.trip_id == trip_id, TripMembership.role == "owner")) or 0


@router.patch("/{trip_id}/members/{user_id}", response_model=S.MemberOut)
def update_member(user_id: str, body: S.MemberUpdate, request: Request, w: TripWriter = Depends(trip_writer("owner"))):
    m = w.db.get(TripMembership, (w.trip.id, user_id))
    if m is None:
        raise not_found("Member not found.")
    if m.role == "owner" and body.role != "owner" and _owner_count(w.db, w.trip.id) <= 1:
        raise ApiError(409, "last_owner", "A trip needs at least one owner.")
    old = m.role
    m.role = body.role
    w.log("update", "member", user_id, f"changed {m.user.display_name} from {old} to {body.role}")
    out = S.MemberOut(user=ser.user_out(m.user), role=m.role, joined_at=m.joined_at)
    return w.done(out)


@router.delete("/{trip_id}/members/{user_id}", status_code=204)
def remove_member(user_id: str, request: Request, w: TripWriter = Depends(trip_writer("viewer"))):
    if user_id != w.user.id:
        w.require("owner")
    m = w.db.get(TripMembership, (w.trip.id, user_id))
    if m is None:
        raise not_found("Member not found.")
    if m.role == "owner" and _owner_count(w.db, w.trip.id) <= 1:
        raise ApiError(409, "last_owner", "A trip needs at least one owner. Make someone else owner first.")
    name = m.user.display_name
    w.db.delete(m)
    w.log("delete", "member", user_id, f"{name} {'left' if user_id == w.user.id else 'was removed'}")
    w.done(None)
    hub = request.app.state.hub
    if hub.loop:
        import asyncio
        asyncio.run_coroutine_threadsafe(hub.disconnect_user(w.trip.id, user_id), hub.loop)
    return Response(status_code=204)


# ---------- invites ----------

@router.get("/{trip_id}/invites", response_model=list[S.InviteOut])
def list_invites(r: TripReader = Depends(trip_reader)):
    if r.role != "owner":
        raise ApiError(403, "forbidden", "Only owners can see invites.")
    return [S.InviteOut.model_validate(i) for i in
            r.db.scalars(select(Invite).where(Invite.trip_id == r.trip.id).order_by(Invite.created_at.desc()))]


@router.post("/{trip_id}/invites", response_model=S.InviteCreated, status_code=201)
def create_invite(body: S.InviteCreate, w: TripWriter = Depends(trip_writer("owner"))):
    token = new_token()
    inv = Invite(trip_id=w.trip.id, token_hash=hash_token(token), label=body.label, role=body.role,
                 expires_at=utcnow() + timedelta(days=body.expires_in_days), max_uses=body.max_uses,
                 created_by=w.user.id, created_at=utcnow())
    w.db.add(inv)
    w.db.flush()
    w.log("create", "invite", inv.id, f"created a {body.role} invite{f' ({body.label})' if body.label else ''}")
    url = f"{get_settings().public_url.rstrip('/')}/join/{token}"
    out = S.InviteCreated(**S.InviteOut.model_validate(inv).model_dump(), token=token, url=url)
    w.mutation_id = None  # never store the raw token in the idempotency table
    return w.done(out, 201)


@router.delete("/{trip_id}/invites/{invite_id}", status_code=204)
def revoke_invite(invite_id: str, w: TripWriter = Depends(trip_writer("owner"))):
    inv = w.db.get(Invite, invite_id)
    if inv is None or inv.trip_id != w.trip.id:
        raise not_found("Invite not found.")
    if inv.revoked_at is None:
        inv.revoked_at = utcnow()
        w.log("update", "invite", inv.id, "revoked an invite")
    w.done(None)
    return Response(status_code=204)


# ---------- change log / undo ----------

@router.get("/{trip_id}/changes", response_model=list[S.ChangeOut])
def changes(r: TripReader = Depends(trip_reader), since_revision: int | None = None,
            limit: int = Query(50, ge=1, le=500)):
    q = select(ChangeLog).where(ChangeLog.trip_id == r.trip.id)
    if since_revision is not None:
        q = q.where(ChangeLog.trip_revision > since_revision).order_by(ChangeLog.id).limit(limit)
        return [ser.change_out(c) for c in r.db.scalars(q)]
    rows = list(r.db.scalars(q.order_by(ChangeLog.id.desc()).limit(limit)))
    return [ser.change_out(c) for c in rows]


@router.post("/{trip_id}/changes/{change_id}/undo", response_model=S.ChangeOut)
def undo_change(change_id: int, w: TripWriter = Depends(trip_writer("editor"))):
    change = w.db.get(ChangeLog, change_id)
    if change is None or change.trip_id != w.trip.id:
        raise not_found("Change not found.")
    entry = undo(w, change)
    return w.done(ser.change_out(entry))
