"""WebSocket sync: authenticated subscription, change events, presence, access control."""
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from .conftest import by_title, join, login, make_user, slot_on, snapshot


def recv_until(ws, kind, limit=10):
    for _ in range(limit):
        msg = ws.receive_json()
        if msg["type"] == kind:
            return msg
    raise AssertionError(f"no {kind} message")


def test_change_events_reach_other_members(app, owner, boston):
    bob = join(app, owner, boston, "bob")
    with bob.c.websocket_connect(f"/ws/trips/{boston}") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "hello" and hello["trip_revision"] >= 1
        presence = recv_until(ws, "presence")
        assert [u["display_name"] for u in presence["users"]] == ["Bob"]

        snap = snapshot(owner, boston)
        walk = next(i for i in snap["items"] if i["activity_id"] == by_title(snap, "Boston Common")["id"])
        sat_eve = slot_on(snap, "2026-11-28", "Evening")
        r = owner.patch(f"/api/trips/{boston}/itinerary/{walk['id']}",
                        json={"expected_revision": walk["revision"], "slot_id": sat_eve["id"]},
                        headers={"X-Mutation-Id": "m-123"})
        assert r.status_code == 200
        ev = recv_until(ws, "change")
        assert ev["trip_revision"] == r.json()["trip_revision"]
        assert ev["mutation_id"] == "m-123" and ev["actor"]["display_name"] == "Alice"
        assert ev["entities"][0] == {"type": "itinerary_item", "id": walk["id"], "action": "move",
                                     "summary": ev["entities"][0]["summary"]}
        assert "moved" in ev["entities"][0]["summary"]


def test_presence_updates(app, owner, boston):
    with owner.c.websocket_connect(f"/ws/trips/{boston}") as ws:
        ws.receive_json()
        recv_until(ws, "presence")
        ws.send_json({"type": "presence", "viewing": "activity:abc"})
        p = recv_until(ws, "presence")
        assert p["users"][0]["viewing"] == "activity:abc"
        ws.send_json({"type": "ping"})
        assert recv_until(ws, "pong")


def test_unauthenticated_and_non_member_sockets_are_closed(app, owner, boston):
    with TestClient(app).websocket_connect(f"/ws/trips/{boston}") as ws:
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
        assert e.value.code == 4401
    make_user(app, "mallory")
    stranger = login(app, "mallory")
    with stranger.c.websocket_connect(f"/ws/trips/{boston}") as ws:
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
        assert e.value.code == 4404


def test_cross_site_socket_is_rejected(owner, boston):
    with owner.c.websocket_connect(f"/ws/trips/{boston}", headers={"Origin": "https://evil.example"}) as ws:
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
        assert e.value.code == 4403


def test_reconnect_resyncs_from_snapshot(app, owner, boston):
    """Events missed while disconnected are recovered from the snapshot + change log, not replayed."""
    bob = join(app, owner, boston, "bob")
    with bob.c.websocket_connect(f"/ws/trips/{boston}") as ws:
        rev = ws.receive_json()["trip_revision"]
    act = by_title(snapshot(owner, boston), "Salem")
    owner.put(f"/api/trips/{boston}/activities/{act['id']}/vote", json={"vote": "like"})
    with bob.c.websocket_connect(f"/ws/trips/{boston}") as ws:
        hello = ws.receive_json()
        assert hello["trip_revision"] == rev + 1
    missed = bob.get(f"/api/trips/{boston}/changes?since_revision={rev}").json()
    assert [c["summary"] for c in missed] == ["voted like on Salem day trip"]
