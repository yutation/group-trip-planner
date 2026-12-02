"""Request dependencies: database sessions, authentication, CSRF/origin checks, trip access and the trip writer."""
import secrets
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from fastapi import Depends, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import utcnow
from .errors import ApiError, ReplayResponse, not_found
from .models import AuthSession, ChangeLog, MutationRecord, Trip, TripMembership, User
from .realtime import Hub
from .security import hash_token, new_token

SESSION_COOKIE = "tp_session"
CSRF_COOKIE = "tp_csrf"
CSRF_HEADER = "x-csrf-token"
MUTATION_HEADER = "x-mutation-id"
ROLE_RANK = {"viewer": 0, "editor": 1, "owner": 2}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def get_read_db(request: Request) -> Iterator[Session]:
    yield from request.app.state.db.read()


def get_write_db(request: Request) -> Iterator[Session]:
    yield from request.app.state.db.write()


def get_hub(request: Request) -> Hub:
    return request.app.state.hub


# ---------- cookies / sessions ----------

def set_session_cookies(response: Response, token: str) -> None:
    s = get_settings()
    max_age = s.session_days * 86400
    response.set_cookie(SESSION_COOKIE, token, max_age=max_age, httponly=True, secure=s.cookie_secure, samesite="lax", path="/")
    response.set_cookie(CSRF_COOKIE, secrets.token_urlsafe(24), max_age=max_age, httponly=False, secure=s.cookie_secure, samesite="lax", path="/")


def clear_session_cookies(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")


def create_session(db: Session, user: User) -> str:
    token = new_token()
    now = utcnow()
    db.add(AuthSession(user_id=user.id, token_hash=hash_token(token), created_at=now, last_seen_at=now,
                       expires_at=now + timedelta(days=get_settings().session_days)))
    return token


def user_from_token(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    sess = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_token(token)))
    if sess is None or sess.expires_at <= datetime.now(timezone.utc) or not sess.user.is_active:
        return None
    return sess.user


def origin_allowed(origin: str | None, host: str | None) -> bool:
    """Same-origin check: the Origin header must match the Host the browser used (or an allowed dev origin)."""
    if not origin:
        return True  # non-browser clients (curl, tests) send no Origin; CSRF token still applies to cookies
    if origin in get_settings().extra_origins:
        return True
    return bool(host) and urlsplit(origin).netloc.lower() == host.lower()


def check_csrf(request: Request) -> None:
    if request.method in SAFE_METHODS:
        return
    if not origin_allowed(request.headers.get("origin"), request.headers.get("host")):
        raise ApiError(403, "bad_origin", "Request came from another site.")
    cookie = request.cookies.get(CSRF_COOKIE)
    header = request.headers.get(CSRF_HEADER)
    if not cookie or not header or not secrets.compare_digest(cookie, header):
        raise ApiError(403, "csrf_failed", "Missing or invalid CSRF token. Reload the page and try again.")


def current_user(request: Request, db: Session = Depends(get_read_db)) -> User:
    user = user_from_token(db, request.cookies.get(SESSION_COOKIE))
    if user is None:
        raise ApiError(401, "unauthenticated", "Please log in.")
    check_csrf(request)
    return user


def optional_user(request: Request, db: Session = Depends(get_read_db)) -> User | None:
    return user_from_token(db, request.cookies.get(SESSION_COOKIE))


# ---------- trip access ----------

def membership(db: Session, trip_id: str, user_id: str) -> tuple[Trip, str]:
    """Return (trip, role). Non-members get 404 so trip IDs can't be probed."""
    row = db.execute(
        select(Trip, TripMembership.role)
        .join(TripMembership, TripMembership.trip_id == Trip.id)
        .where(Trip.id == trip_id, TripMembership.user_id == user_id)
    ).first()
    if row is None:
        raise not_found("Trip not found.")
    return row[0], row[1]


def require_role(role: str, min_role: str) -> None:
    if ROLE_RANK[role] < ROLE_RANK[min_role]:
        need = {"editor": "an editor", "owner": "the trip owner"}.get(min_role, min_role)
        raise ApiError(403, "forbidden", f"You need to be {need} to do that.")


class TripReader:
    def __init__(self, db: Session, trip: Trip, user: User, role: str):
        self.db, self.trip, self.user, self.role = db, trip, user, role


def trip_reader(trip_id: str, user: User = Depends(current_user), db: Session = Depends(get_read_db)) -> TripReader:
    trip, role = membership(db, trip_id, user.id)
    return TripReader(db, trip, user, role)


class TripWriter:
    """One write transaction against one trip.

    Endpoints call `bump()` (via `log`) for every logical change and finish with `done(out)`, which
    stores the idempotency record, commits, and broadcasts a change event to connected clients.
    Raising before `done` rolls everything back.
    """

    def __init__(self, db: Session, trip: Trip, user: User, role: str, mutation_id: str | None, hub: Hub):
        self.db, self.trip, self.user, self.role = db, trip, user, role
        self.mutation_id, self.hub = mutation_id, hub
        self.entries: list[ChangeLog] = []
        self._bumped = False
        self.extra_events: list[dict] = []

    def require(self, min_role: str) -> None:
        require_role(self.role, min_role)

    def bump(self) -> int:
        if not self._bumped:
            self.trip.revision += 1
            self.trip.updated_at = utcnow()
            self._bumped = True
        return self.trip.revision

    def log(self, action: str, entity_type: str, entity_id: str, summary: str,
            before: dict | None = None, after: dict | None = None, undoable: bool = False) -> ChangeLog:
        rev = self.bump()
        entry = ChangeLog(trip_id=self.trip.id, trip_revision=rev, actor_id=self.user.id, action=action,
                          entity_type=entity_type, entity_id=entity_id, summary=summary[:300],
                          before=jsonable_encoder(before) if before is not None else None,
                          after=jsonable_encoder(after) if after is not None else None,
                          mutation_id=self.mutation_id, undoable=undoable, created_at=utcnow())
        self.db.add(entry)
        self.entries.append(entry)
        return entry

    def done(self, out, status: int = 200):
        body = jsonable_encoder(out)
        if self.mutation_id:
            self.db.add(MutationRecord(trip_id=self.trip.id, mutation_id=self.mutation_id, user_id=self.user.id,
                                       status_code=status, response=body, created_at=utcnow()))
        self.db.commit()
        if self.entries:
            self.hub.publish(self.trip.id, {
                "type": "change",
                "trip_id": self.trip.id,
                "trip_revision": self.trip.revision,
                "mutation_id": self.mutation_id,
                "actor": {"id": self.user.id, "display_name": self.user.display_name},
                "entities": [{"type": e.entity_type, "id": e.entity_id, "action": e.action, "summary": e.summary}
                             for e in self.entries],
                "at": utcnow().isoformat(),
            })
        for ev in self.extra_events:
            self.hub.publish(self.trip.id, ev)
        return out


def trip_writer(min_role: str = "editor"):
    def dep(trip_id: str, request: Request, user: User = Depends(current_user),
            db: Session = Depends(get_write_db)) -> TripWriter:
        trip, role = membership(db, trip_id, user.id)  # first statement: takes the write lock
        require_role(role, min_role)
        mutation_id = request.headers.get(MUTATION_HEADER)
        if mutation_id:
            if len(mutation_id) > 64:
                raise ApiError(422, "validation_error", "Mutation ID is too long.")
            rec = db.get(MutationRecord, (trip.id, mutation_id))
            if rec is not None:
                if rec.user_id != user.id:
                    raise ApiError(409, "mutation_id_reused", "This mutation ID was already used.")
                raise ReplayResponse(rec.status_code, rec.response)
        return TripWriter(db, trip, user, role, mutation_id, request.app.state.hub)

    return dep
