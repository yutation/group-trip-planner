"""Authenticated per-trip WebSocket: change events (server -> client) and presence (both ways).

Close codes: 4401 not logged in, 4403 access revoked / bad origin, 4404 trip not found or not a member,
1012 server stopping (clients reconnect with backoff and re-fetch the snapshot).
"""
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from ..deps import SESSION_COOKIE, membership, origin_allowed, user_from_token
from ..errors import ApiError
from ..realtime import Conn

router = APIRouter()
MAX_MESSAGE = 2048


@router.websocket("/ws/trips/{trip_id}")
async def trip_socket(websocket: WebSocket, trip_id: str):
    app = websocket.app
    hub = app.state.hub
    token = websocket.cookies.get(SESSION_COOKIE)

    def authenticate():
        with app.state.db.ReadSession() as db:
            user = user_from_token(db, token)
            if user is None:
                return None, None, None
            try:
                trip, role = membership(db, trip_id, user.id)
            except ApiError:
                return user, None, None
            return user, trip, role

    await websocket.accept()
    if not origin_allowed(websocket.headers.get("origin"), websocket.headers.get("host")):
        await websocket.close(code=4403, reason="bad origin")
        return
    user, trip, role = await run_in_threadpool(authenticate)
    if user is None:
        await websocket.close(code=4401, reason="not logged in")
        return
    if trip is None:
        await websocket.close(code=4404, reason="trip not found")
        return

    conn = Conn(ws=websocket, user_id=user.id, display_name=user.display_name)
    await websocket.send_json({"type": "hello", "trip_id": trip_id, "trip_revision": trip.revision, "role": role,
                               "user": {"id": user.id, "display_name": user.display_name}})
    await hub.join(trip_id, conn)
    try:
        while True:
            raw = await websocket.receive_text()
            if len(raw) > MAX_MESSAGE:
                continue
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(msg, dict):
                continue
            kind = msg.get("type")
            if kind == "presence":
                def clean(v):
                    return str(v)[:80] if isinstance(v, str) and v else None
                viewing, editing = clean(msg.get("viewing")), clean(msg.get("editing"))
                if (viewing, editing) != (conn.viewing, conn.editing):
                    conn.viewing, conn.editing = viewing, editing
                    await hub.broadcast_presence(trip_id)
            elif kind == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except RuntimeError:  # socket closed by the server (e.g. access revoked)
        pass
    finally:
        await hub.leave(trip_id, conn)
