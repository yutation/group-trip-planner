"""Login/logout/session and invite redemption (which can create an account)."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import schemas as S
from ..db import utcnow
from ..deps import (
    SESSION_COOKIE,
    TripWriter,
    clear_session_cookies,
    create_session,
    current_user,
    get_write_db,
    optional_user,
    origin_allowed,
    set_session_cookies,
)
from ..errors import ApiError
from ..models import AuthSession, Invite, Trip, TripMembership, User
from ..security import DUMMY_HASH, hash_password, hash_token, invite_limiter, login_limiter, verify_password
from ..services.serialize import user_out

router = APIRouter(prefix="/api", tags=["auth"])


def client_ip(request: Request) -> str:
    ip = request.client.host if request.client else "unknown"
    # Only trust X-Forwarded-For from the local reverse proxy.
    if ip in ("127.0.0.1", "::1"):
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
    return ip


def _require_same_origin(request: Request) -> None:
    if not origin_allowed(request.headers.get("origin"), request.headers.get("host")):
        raise ApiError(403, "bad_origin", "Request came from another site.")


@router.post("/auth/login", response_model=S.SessionOut)
def login(body: S.LoginIn, request: Request, response: Response, db: Session = Depends(get_write_db)):
    _require_same_origin(request)
    ip = client_ip(request)
    username = body.username.strip().lower()
    if not login_limiter.hit(f"{ip}:{username}") or not login_limiter.hit(f"user:{username}"):
        raise ApiError(429, "rate_limited", "Too many login attempts. Wait 15 minutes and try again.")
    user = db.scalar(select(User).where(User.username == username))
    ok = verify_password(body.password, user.password_hash if user else DUMMY_HASH)
    if not ok or user is None or not user.is_active:
        raise ApiError(401, "invalid_credentials", "Wrong username or password.")
    token = create_session(db, user)
    db.commit()
    set_session_cookies(response, token)
    return S.SessionOut(user=user_out(user))


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, _user: User = Depends(current_user), db: Session = Depends(get_write_db)):
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == hash_token(token)))
        db.commit()
    clear_session_cookies(response)
    response.status_code = 204
    return response


@router.get("/auth/session", response_model=S.SessionOut)
def session(user: User = Depends(current_user)):
    return S.SessionOut(user=user_out(user))


@router.post("/auth/password", status_code=204)
def change_password(body: S.PasswordChangeIn, request: Request, response: Response,
                    user: User = Depends(current_user), db: Session = Depends(get_write_db)):
    u = db.get(User, user.id)
    if not verify_password(body.current_password, u.password_hash):
        raise ApiError(400, "invalid_credentials", "Current password is wrong.")
    u.password_hash = hash_password(body.new_password)
    # Sign out every other session.
    db.execute(delete(AuthSession).where(AuthSession.user_id == u.id,
                                         AuthSession.token_hash != hash_token(request.cookies.get(SESSION_COOKIE, ""))))
    db.commit()
    response.status_code = 204
    return response


# ---------- invites ----------

def _invite_problem(inv: Invite | None) -> str | None:
    if inv is None:
        return "This invite link is not valid."
    if inv.revoked_at is not None:
        return "This invite link was revoked."
    if inv.expires_at <= datetime.now(timezone.utc):
        return "This invite link has expired."
    if inv.used_count >= inv.max_uses:
        return "This invite link has been used up."
    return None


@router.get("/invites/{token}", response_model=S.InvitePreview)
def preview_invite(token: str, request: Request, db: Session = Depends(get_write_db)):
    if not invite_limiter.hit(client_ip(request)):
        raise ApiError(429, "rate_limited", "Too many attempts. Wait a few minutes and try again.")
    inv = db.scalar(select(Invite).where(Invite.token_hash == hash_token(token)))
    problem = _invite_problem(inv)
    if inv is None:
        raise ApiError(404, "invalid_invite", problem)
    trip = db.get(Trip, inv.trip_id)
    db.rollback()
    return S.InvitePreview(trip_name=trip.name, trip_dates=f"{trip.start_date:%b %d} – {trip.end_date:%b %d, %Y}",
                           role=inv.role, valid=problem is None, reason=problem)


@router.post("/invites/redeem", response_model=S.RedeemOut)
def redeem_invite(body: S.InviteRedeem, request: Request, response: Response,
                  user: User | None = Depends(optional_user), db: Session = Depends(get_write_db)):
    _require_same_origin(request)
    if not invite_limiter.hit(client_ip(request)):
        raise ApiError(429, "rate_limited", "Too many attempts. Wait a few minutes and try again.")
    inv = db.scalar(select(Invite).where(Invite.token_hash == hash_token(body.token)))
    problem = _invite_problem(inv)
    if problem:
        raise ApiError(410 if inv else 404, "invalid_invite", problem)

    new_session = None
    if user is None:
        if body.account is None:
            raise ApiError(422, "account_required", "Choose a username, display name and password to join.")
        acct = body.account
        user = User(username=acct.username.lower(), display_name=acct.display_name,
                    password_hash=hash_password(acct.password))
        db.add(user)
        try:
            db.flush()
        except IntegrityError:
            raise ApiError(409, "username_taken", "That username is taken. Pick another, or log in first.")
        new_session = create_session(db, user)
    else:
        user = db.get(User, user.id)

    trip = db.get(Trip, inv.trip_id)
    existing = db.get(TripMembership, (trip.id, user.id))
    if existing is None:
        db.add(TripMembership(trip_id=trip.id, user_id=user.id, role=inv.role, joined_at=utcnow()))
        inv.used_count += 1
        w = TripWriter(db, trip, user, inv.role, None, request.app.state.hub)
        w.log("join", "member", user.id, f"{user.display_name} joined as {inv.role}")
        w.done(None)
    else:
        db.commit()
    if new_session:
        set_session_cookies(response, new_session)
    return S.RedeemOut(user=user_out(user), trip_id=trip.id)
