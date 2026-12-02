"""API integration tests, organised around the acceptance criteria."""
import json
import uuid

from fastapi.testclient import TestClient

from .conftest import SEED, REPO, by_title, join, login, make_user, slot_on, snapshot


# ---------- auth / security ----------

def test_login_logout_and_bad_password(app):
    make_user(app, "bob")
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"username": "bob", "password": "nope-nope"}).status_code == 401
    r = c.post("/api/auth/login", json={"username": "BOB", "password": "password123"})
    assert r.status_code == 200
    assert "httponly" in r.headers["set-cookie"].lower() and "samesite=lax" in r.headers["set-cookie"].lower()
    assert c.get("/api/auth/session").json()["user"]["username"] == "bob"
    csrf = c.cookies.get("tp_csrf")
    assert c.post("/api/auth/logout", headers={"X-CSRF-Token": csrf}).status_code == 204
    assert c.get("/api/auth/session").status_code == 401


def test_mutations_require_csrf_token_and_same_origin(owner):
    body = {"name": "X", "start_date": "2027-01-01", "end_date": "2027-01-02", "timezone": "UTC"}
    r = owner.c.post("/api/trips", json=body)  # no CSRF header
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"
    r = owner.post("/api/trips", json=body, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "bad_origin"
    assert owner.post("/api/trips", json=body).status_code == 201


def test_login_is_rate_limited(app):
    make_user(app, "carol")
    c = TestClient(app)
    codes = [c.post("/api/auth/login", json={"username": "carol", "password": "wrong-pass"}).status_code for _ in range(12)]
    assert codes[-1] == 429


def test_errors_have_consistent_shape(owner):
    r = owner.post("/api/trips", json={"name": "", "start_date": "2027-01-01", "end_date": "2027-01-02"})
    assert r.status_code == 422
    assert set(r.json()["error"]) == {"code", "message", "details"}


# ---------- trips, isolation, invites, roles ----------

def test_trip_b_is_isolated_and_needs_no_code_changes(app, owner, boston):
    # Trip B: a different city, country and timezone, created through the normal API.
    r = owner.post("/api/trips", json={"name": "Lisbon Spring", "start_date": "2027-03-10", "end_date": "2027-03-12",
                                       "timezone": "Europe/Lisbon", "base_name": "Lisbon", "base_lat": 38.72, "base_lon": -9.14})
    assert r.status_code == 201
    trip_b = r.json()["id"]
    snap_b = snapshot(owner, trip_b)
    assert snap_b["activities"] == [] and len(snap_b["slots"]) == 9  # 3 days x default slots
    # Kyoto fixture also imports cleanly.
    assert owner.post("/api/trips/import", json=json.loads((REPO / "seed" / "example_kyoto_2027.json").read_text())).status_code == 201

    # Entities of one trip can't be used through another trip's URL.
    boston_act = snapshot(owner, boston)["activities"][0]["id"]
    r = owner.post(f"/api/trips/{trip_b}/itinerary", json={"activity_id": boston_act, "local_date": "2027-03-10",
                                                          "start_time": "10:00"})
    assert r.status_code == 404

    # A stranger can't see either trip (404, not 403, so IDs can't be probed).
    make_user(app, "mallory")
    stranger = login(app, "mallory")
    assert stranger.get(f"/api/trips/{boston}").status_code == 404
    assert stranger.get("/api/trips").json() == []


def test_three_users_join_by_invite_and_roles_are_enforced(app, owner, boston):
    bob = join(app, owner, boston, "bob", "editor")
    cara = join(app, owner, boston, "cara", "editor")
    vic = join(app, owner, boston, "vic", "viewer")
    snap = snapshot(owner, boston)
    assert sorted(m["role"] for m in snap["members"]) == ["editor", "editor", "owner", "viewer"]

    act = by_title(snap, "North End")
    sat = slot_on(snap, "2026-11-28", "Evening")
    # Viewers can vote and comment but not edit plans.
    assert vic.put(f"/api/trips/{boston}/activities/{act['id']}/vote", json={"vote": "like"}).status_code == 200
    assert vic.post(f"/api/trips/{boston}/comments", json={"activity_id": act["id"], "body": "yum"}).status_code == 201
    r = vic.post(f"/api/trips/{boston}/itinerary", json={"activity_id": act["id"], "slot_id": sat["id"]})
    assert r.status_code == 403
    # Editors can schedule; only owners manage invites.
    assert bob.post(f"/api/trips/{boston}/itinerary", json={"activity_id": act["id"], "slot_id": sat["id"]}).status_code == 201
    assert cara.post(f"/api/trips/{boston}/invites", json={"role": "editor"}).status_code == 403


def test_invite_tokens_are_hashed_limited_and_revocable(app, owner, boston):
    inv = owner.post(f"/api/trips/{boston}/invites", json={"role": "viewer", "max_uses": 1}).json()
    with app.state.db.ReadSession() as s:
        from app.models import Invite
        row = s.get(Invite, inv["id"])
        assert row.token_hash != inv["token"] and inv["token"] not in row.token_hash
    c = TestClient(app)
    assert c.get(f"/api/invites/{inv['token']}").json()["valid"] is True
    acct = {"username": "dave", "display_name": "Dave", "password": "password123"}
    assert c.post("/api/invites/redeem", json={"token": inv["token"], "account": acct}).status_code == 200
    c2 = TestClient(app)
    r = c2.post("/api/invites/redeem", json={"token": inv["token"], "account": {**acct, "username": "erin"}})
    assert r.status_code == 410  # used up
    inv2 = owner.post(f"/api/trips/{boston}/invites", json={"role": "viewer"}).json()
    assert owner.delete(f"/api/trips/{boston}/invites/{inv2['id']}").status_code == 204
    assert TestClient(app).get(f"/api/invites/{inv2['token']}").json()["valid"] is False


# ---------- Boston seed acceptance ----------

def test_boston_seed_imports_as_editable_records(owner, boston):
    snap = snapshot(owner, boston)
    assert snap["trip"]["name"] == "Boston Thanksgiving 2026"
    assert snap["trip"]["timezone"] == "America/New_York"
    assert len(snap["activities"]) >= 20 and len(snap["items"]) == 3
    gathering = by_title(snap, "Thanksgiving meal")
    item = next(i for i in snap["items"] if i["activity_id"] == gathering["id"])
    assert item["locked"] and gathering["status"] == "locked"
    # Every record is editable.
    mfa = by_title(snap, "Museum of Fine Arts")
    r = owner.patch(f"/api/trips/{boston}/activities/{mfa['id']}", json={"expected_revision": mfa["revision"],
                                                                         "priority": "must_do"})
    assert r.status_code == 200 and r.json()["priority"] == "must_do"
    assert snap["trip"]["settings"]["arrival"]["time_unknown"] is True
    assert snap["trip"]["settings"]["car_available"] is None


def test_nov29_local_only_blocks_newport_with_explanation_and_override(owner, boston):
    snap = snapshot(owner, boston)
    newport = by_title(snap, "Newport")
    sun_am = slot_on(snap, "2026-11-29", "Morning")
    recs = owner.get(f"/api/trips/{boston}/slots/{sun_am['id']}/recommendations").json()
    ev = next(r for r in recs["results"] if r["activity_id"] == newport["id"])
    assert ev["status"] == "blocked"
    msgs = [r for r in ev["reasons"] if r["code"] == "distance_not_allowed"]
    assert msgs and "local" in msgs[0]["message"] and msgs[0]["overridable"]

    r = owner.post(f"/api/trips/{boston}/itinerary", json={"activity_id": newport["id"], "slot_id": sun_am["id"]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "placement_blocked"
    assert any(x["code"] == "distance_not_allowed" for x in r.json()["error"]["details"]["reasons"])

    r = owner.post(f"/api/trips/{boston}/itinerary", json={"activity_id": newport["id"], "slot_id": sun_am["id"],
                                                          "override_reason": "Leaving very early; we accept the risk"})
    assert r.status_code == 201
    item = r.json()["item"]
    assert "distance_not_allowed" in item["override_codes"] and item["override_reason"]


def test_thanksgiving_hours_are_uncertain_not_assumed_open(owner, boston):
    snap = snapshot(owner, boston)
    thu_am = slot_on(snap, "2026-11-26", "Morning")
    recs = {r["activity_id"]: r for r in owner.get(f"/api/trips/{boston}/slots/{thu_am['id']}/recommendations").json()["results"]}
    mfa = recs[by_title(snap, "Museum of Fine Arts")["id"]]
    assert any(r["code"] == "closure_unverified" and "verification" in r["message"] for r in mfa["reasons"])
    gardner = recs[by_title(snap, "Isabella")["id"]]
    assert any(r["code"] == "hours_unknown" and "Thanksgiving" in r["message"] for r in gardner["reasons"])
    for r in recs.values():
        assert not any(x["code"] == "open_verified" for x in r["reasons"])


def test_manual_cloudy_weather_survives_refresh(owner, boston, weather, app):
    weather.rain_dates = {__import__("datetime").date(2026, 11, 29)}
    snap = snapshot(owner, boston)
    sun_am = slot_on(snap, "2026-11-29", "Morning")
    assert sun_am["weather_override"] == "cloudy"  # seeded planning assumption
    r = owner.post(f"/api/trips/{boston}/weather/refresh?force=true")
    assert r.status_code == 200 and r.json()["fetched"] >= 1, r.text
    w = owner.get(f"/api/trips/{boston}/weather").json()
    s = next(x for x in w["slots"] if x["slot_id"] == sun_am["id"])
    assert s["effective"] == "cloudy" and s["effective_source"] == "override"
    assert s["forecast"]["condition"] == "rain" and s["forecast"]["source"] == "Fake forecast"
    assert slot_on(snapshot(owner, boston), "2026-11-29", "Morning")["weather_override"] == "cloudy"
    # Clearing and re-setting the override is a normal, revision-checked edit.
    r = owner.put(f"/api/trips/{boston}/slots/{sun_am['id']}/weather",
                  json={"expected_revision": sun_am["revision"], "condition": None})
    assert r.status_code == 200 and r.json()["weather_override"] is None
    r = owner.put(f"/api/trips/{boston}/slots/{sun_am['id']}/weather",
                  json={"expected_revision": sun_am["revision"], "condition": "cloudy"})
    assert r.status_code == 409


def test_weather_failure_keeps_app_working(owner, boston, weather):
    weather.fail = True
    r = owner.post(f"/api/trips/{boston}/weather/refresh?force=true")
    assert r.status_code == 200 and r.json()["errors"]
    snap = snapshot(owner, boston)
    sat = slot_on(snap, "2026-11-28", "Full day")
    recs = owner.get(f"/api/trips/{boston}/slots/{sat['id']}/recommendations")
    assert recs.status_code == 200
    assert any(x["code"] == "weather_unknown" for r in recs.json()["results"] for x in r["reasons"])


def test_locked_gathering_is_preserved_by_recommendations_and_weather(owner, boston, weather):
    snap = snapshot(owner, boston)
    gathering = by_title(snap, "Thanksgiving meal")
    item = next(i for i in snap["items"] if i["activity_id"] == gathering["id"])
    for s in snap["slots"]:
        assert owner.get(f"/api/trips/{boston}/slots/{s['id']}/recommendations").status_code == 200
    owner.post(f"/api/trips/{boston}/weather/refresh?force=true")
    owner.get(f"/api/trips/{boston}/itinerary/evaluation")
    after = next(i for i in snapshot(owner, boston)["items"] if i["id"] == item["id"])
    assert after == item
    # Moving or deleting it is refused while locked.
    r = owner.patch(f"/api/trips/{boston}/itinerary/{item['id']}",
                    json={"expected_revision": item["revision"], "start_time": "15:00"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "item_locked"
    assert owner.delete(f"/api/trips/{boston}/itinerary/{item['id']}?expected_revision={item['revision']}").status_code == 409
    # Scheduling into its time is a hard conflict that needs an explicit override.
    north = by_title(snap, "North End")
    r = owner.post(f"/api/trips/{boston}/itinerary", json={"activity_id": north["id"], "local_date": "2026-11-26",
                                                          "start_time": "15:00", "end_time": "16:00"})
    assert r.status_code == 422
    assert any(x["code"] == "overlaps_locked" for x in r.json()["error"]["details"]["reasons"])


# ---------- collaboration: revisions, conflicts, idempotency, undo ----------

def test_concurrent_edit_of_same_item_is_not_lost(app, owner, boston):
    bob = join(app, owner, boston, "bob")
    snap = snapshot(owner, boston)
    walk = next(i for i in snap["items"] if i["activity_id"] == by_title(snap, "Boston Common")["id"])
    r1 = owner.patch(f"/api/trips/{boston}/itinerary/{walk['id']}",
                     json={"expected_revision": walk["revision"], "start_time": "09:30", "end_time": "10:45"})
    assert r1.status_code == 200
    r2 = bob.patch(f"/api/trips/{boston}/itinerary/{walk['id']}",
                   json={"expected_revision": walk["revision"], "notes": "bob's note"})
    assert r2.status_code == 409
    err = r2.json()["error"]
    assert err["code"] == "stale_revision" and err["details"]["current"]["local_start"] == "09:30:00"
    # Bob reapplies on top of the latest version; both edits survive.
    cur = err["details"]["current"]
    r3 = bob.patch(f"/api/trips/{boston}/itinerary/{walk['id']}", json={"expected_revision": cur["revision"], "notes": "bob's note"})
    assert r3.status_code == 200
    final = r3.json()["item"]
    assert final["local_start"] == "09:30:00" and final["notes"] == "bob's note"


def test_non_overlapping_edits_both_succeed(app, owner, boston):
    bob = join(app, owner, boston, "bob")
    snap = snapshot(owner, boston)
    a1, a2 = by_title(snap, "Freedom Trail"), by_title(snap, "Salem")
    assert owner.patch(f"/api/trips/{boston}/activities/{a1['id']}", json={"expected_revision": a1["revision"], "priority": "must_do"}).status_code == 200
    assert bob.patch(f"/api/trips/{boston}/activities/{a2['id']}", json={"expected_revision": a2["revision"], "priority": "must_do"}).status_code == 200


def test_mutation_id_makes_create_idempotent(owner, boston):
    snap = snapshot(owner, boston)
    act, slot = by_title(snap, "North End"), slot_on(snap, "2026-11-27", "Evening")
    mid = str(uuid.uuid4())
    body = {"activity_id": act["id"], "slot_id": slot["id"]}
    r1 = owner.post(f"/api/trips/{boston}/itinerary", json=body, headers={"X-Mutation-Id": mid})
    r2 = owner.post(f"/api/trips/{boston}/itinerary", json=body, headers={"X-Mutation-Id": mid})
    assert r1.status_code == r2.status_code == 201
    assert r1.json()["item"]["id"] == r2.json()["item"]["id"] and r2.headers.get("x-mutation-replayed") == "true"
    assert len([i for i in snapshot(owner, boston)["items"] if i["activity_id"] == act["id"]]) == 1


def test_move_and_undo(owner, boston):
    snap = snapshot(owner, boston)
    walk = next(i for i in snap["items"] if i["activity_id"] == by_title(snap, "Boston Common")["id"])
    sat_eve = slot_on(snap, "2026-11-28", "Evening")
    r = owner.patch(f"/api/trips/{boston}/itinerary/{walk['id']}", json={"expected_revision": walk["revision"], "slot_id": sat_eve["id"]})
    assert r.status_code == 200 and r.json()["item"]["local_date"] == "2026-11-28"
    change = owner.get(f"/api/trips/{boston}/changes?limit=1").json()[0]
    assert change["action"] == "move" and change["undoable"]
    r = owner.post(f"/api/trips/{boston}/changes/{change['id']}/undo")
    assert r.status_code == 200
    back = next(i for i in snapshot(owner, boston)["items"] if i["id"] == walk["id"])
    assert back["local_date"] == "2026-11-26" and back["local_start"] == walk["local_start"]
    assert owner.post(f"/api/trips/{boston}/changes/{change['id']}/undo").status_code == 409


def test_change_log_and_snapshot_revision(owner, boston):
    snap = snapshot(owner, boston)
    rev = snap["trip_revision"]
    act = by_title(snap, "North End")
    owner.put(f"/api/trips/{boston}/activities/{act['id']}/vote", json={"vote": "like"})
    changes = owner.get(f"/api/trips/{boston}/changes?since_revision={rev}").json()
    assert len(changes) == 1 and changes[0]["trip_revision"] == rev + 1 and changes[0]["actor"]["username"] == "alice"
    assert snapshot(owner, boston)["trip_revision"] == rev + 1


def test_comments_votes_and_aggregate(app, owner, boston):
    bob = join(app, owner, boston, "bob")
    snap = snapshot(owner, boston)
    act = by_title(snap, "Rockport")
    owner.put(f"/api/trips/{boston}/activities/{act['id']}/vote", json={"vote": "like"})
    bob.put(f"/api/trips/{boston}/activities/{act['id']}/vote", json={"vote": "skip", "favorite": True})
    a = by_title(snapshot(owner, boston), "Rockport")
    assert sorted(v["vote"] for v in a["votes"]) == ["like", "skip"]
    c = bob.post(f"/api/trips/{boston}/comments", json={"activity_id": act["id"], "body": "<b>windy?</b>"}).json()
    assert c["body"] == "<b>windy?</b>"  # stored as text; the UI never renders it as HTML
    assert owner.patch(f"/api/trips/{boston}/comments/{c['id']}", json={"body": "hijack"}).status_code == 403
    listing = owner.get(f"/api/trips/{boston}/comments?activity_id={act['id']}").json()
    assert [x["user"]["display_name"] for x in listing] == ["Bob"]


# ---------- export / import / clone / delete ----------

def test_export_import_roundtrip_and_clone(owner, boston):
    exported = owner.get(f"/api/trips/{boston}/export")
    assert exported.status_code == 200 and "attachment" in exported.headers["content-disposition"]
    data = exported.json()
    assert data["format"] == "travel-planner-trip" and len(data["activities"]) >= 20
    r = owner.post("/api/trips/import?name=Copy", json=data)
    assert r.status_code == 201
    copy = snapshot(owner, r.json()["id"])
    assert len(copy["activities"]) == len(data["activities"]) and len(copy["items"]) == 3

    r = owner.post(f"/api/trips/{boston}/clone", json={"name": "Boston 2027", "start_date": "2027-11-24",
                                                      "include_activities": True, "include_itinerary": False})
    assert r.status_code == 201
    clone = snapshot(owner, r.json()["id"])
    assert clone["trip"]["start_date"] == "2027-11-24" and clone["items"] == []
    assert clone["trip"]["settings"]["holidays"][0]["date"] == "2027-11-25"
    assert len(clone["members"]) == 1  # invites/members never copied

    csv = owner.get(f"/api/trips/{boston}/export/activities.csv")
    assert csv.status_code == 200 and csv.text.startswith("title,")


def test_delete_trip_requires_typed_confirmation(owner, boston):
    r = owner.delete(f"/api/trips/{boston}", json={"confirm_name": "boston"})
    assert r.status_code == 422
    assert owner.delete(f"/api/trips/{boston}", json={"confirm_name": "Boston Thanksgiving 2026"}).status_code == 204
    assert owner.get(f"/api/trips/{boston}").status_code == 404


def test_invalid_import_is_rejected(owner):
    r = owner.post("/api/trips/import", json={"format": "something-else"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_import"


def test_placement_outside_trip_or_dst_gap_is_rejected(owner):
    t = owner.post("/api/trips", json={"name": "DST", "start_date": "2027-03-13", "end_date": "2027-03-15",
                                       "timezone": "America/New_York"}).json()
    a = owner.post(f"/api/trips/{t['id']}/activities", json={"title": "Brunch", "duration_min_minutes": 60}).json()
    r = owner.post(f"/api/trips/{t['id']}/itinerary", json={"activity_id": a["id"], "local_date": "2027-03-14", "start_time": "02:30"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "nonexistent_local_time"
    r = owner.post(f"/api/trips/{t['id']}/itinerary", json={"activity_id": a["id"], "local_date": "2027-04-01", "start_time": "10:00"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "outside_trip"
    r = owner.post(f"/api/trips/{t['id']}/itinerary", json={"activity_id": a["id"], "local_date": "2027-03-14",
                                                           "start_time": "09:00", "end_time": "10:00"})
    assert r.status_code == 201
    item = r.json()["item"]
    assert item["start_at"].endswith("13:00:00Z") or item["start_at"].startswith("2027-03-14T13:00:00")  # EDT = UTC-4


def test_health(app):
    r = TestClient(app).get("/api/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"
