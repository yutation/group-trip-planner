"""Per-trip WebSocket fan-out and ephemeral presence. Single process only (one uvicorn worker)."""
import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone

from fastapi import WebSocket

log = logging.getLogger("planner.realtime")
SEND_TIMEOUT = 5.0


@dataclass(eq=False)
class Conn:
    ws: WebSocket
    user_id: str
    display_name: str
    viewing: str | None = None
    editing: str | None = None
    connected_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


class Hub:
    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self._trips: dict[str, set[Conn]] = {}

    def bind_loop(self) -> None:
        self.loop = asyncio.get_running_loop()

    def connections(self, trip_id: str) -> int:
        return len(self._trips.get(trip_id, ()))

    async def join(self, trip_id: str, conn: Conn) -> None:
        self._trips.setdefault(trip_id, set()).add(conn)
        await self.broadcast_presence(trip_id)

    async def leave(self, trip_id: str, conn: Conn) -> None:
        conns = self._trips.get(trip_id)
        if conns and conn in conns:
            conns.discard(conn)
            if not conns:
                self._trips.pop(trip_id, None)
            await self.broadcast_presence(trip_id)

    def presence(self, trip_id: str) -> list[dict]:
        by_user: dict[str, dict] = {}
        for c in self._trips.get(trip_id, ()):
            p = by_user.setdefault(c.user_id, {"user_id": c.user_id, "display_name": c.display_name,
                                               "viewing": None, "editing": None, "connections": 0})
            p["connections"] += 1
            p["viewing"] = p["viewing"] or c.viewing
            p["editing"] = p["editing"] or c.editing
        return sorted(by_user.values(), key=lambda p: p["display_name"].lower())

    async def broadcast_presence(self, trip_id: str) -> None:
        await self.broadcast(trip_id, {"type": "presence", "trip_id": trip_id, "users": self.presence(trip_id)})

    async def _send(self, trip_id: str, conn: Conn, message: dict) -> None:
        try:
            await asyncio.wait_for(conn.ws.send_json(message), SEND_TIMEOUT)
        except Exception:  # dead or slow client: drop it; it will reconnect and resync
            self._trips.get(trip_id, set()).discard(conn)
            try:
                await conn.ws.close(code=1011)
            except Exception:
                pass

    async def broadcast(self, trip_id: str, message: dict) -> None:
        conns = list(self._trips.get(trip_id, ()))
        if conns:
            await asyncio.gather(*(self._send(trip_id, c, message) for c in conns))

    def publish(self, trip_id: str, message: dict) -> None:
        """Thread-safe broadcast, for use from synchronous endpoints after commit."""
        if self.loop is None or self.loop.is_closed():
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is self.loop:
            self.loop.create_task(self.broadcast(trip_id, message))
        else:
            asyncio.run_coroutine_threadsafe(self.broadcast(trip_id, message), self.loop)

    async def disconnect_trip(self, trip_id: str, code: int = 4403, reason: str = "access revoked") -> None:
        for c in list(self._trips.pop(trip_id, ())):
            try:
                await c.ws.close(code=code, reason=reason)
            except Exception:
                pass

    async def disconnect_user(self, trip_id: str, user_id: str) -> None:
        for c in [c for c in self._trips.get(trip_id, ()) if c.user_id == user_id]:
            self._trips[trip_id].discard(c)
            try:
                await c.ws.close(code=4403, reason="access revoked")
            except Exception:
                pass
        await self.broadcast_presence(trip_id)

    async def close_all(self) -> None:
        """Server shutdown: tell clients to reconnect later (1012 = service restart)."""
        for trip_id in list(self._trips):
            for c in list(self._trips.pop(trip_id, ())):
                try:
                    await c.ws.close(code=1012, reason="server stopping")
                except Exception:
                    pass
