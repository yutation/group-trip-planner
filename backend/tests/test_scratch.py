"""Scratchpad: shared draft blocks that never touch the itinerary until promoted."""
from .conftest import by_title, join, snapshot


def make(api, trip, **body):
    base = {"date": "2026-11-27", "start_time": "10:00", "end_time": "12:00"}
    return api.post(f"/api/trips/{trip}/scratch", json={**base, **body})


def test_drafts_are_shared_editable_and_overlap_freely(app, owner, boston):
    bob = join(app, owner, boston, "bob")
    snap = snapshot(owner, boston)
    mfa = by_title(snap, "Museum of Fine Arts")
    a = make(owner, boston, activity_id=mfa["id"])
    b = make(bob, boston, title="Coffee break", start_time="11:00", end_time="11:30")  # overlaps a
    assert a.status_code == b.status_code == 201
    shared = snapshot(bob, boston)
    assert {x["id"] for x in shared["scratch"]} == {a.json()["id"], b.json()["id"]}
    assert len(shared["items"]) == len(snap["items"])  # itinerary untouched

    # Move to another day and resize.
    r = bob.patch(f"/api/trips/{boston}/scratch/{a.json()['id']}",
                  json={"expected_revision": 1, "date": "2026-11-28", "start_time": "09:00", "end_time": "13:30"})
    assert r.status_code == 200 and r.json()["date"] == "2026-11-28" and r.json()["revision"] == 2
    # A stale edit is rejected with the current copy.
    r = owner.patch(f"/api/trips/{boston}/scratch/{a.json()['id']}", json={"expected_revision": 1, "end_time": "12:30"})
    assert r.status_code == 409 and r.json()["error"]["details"]["current"]["end_time"] == "13:30:00"


def test_draft_validation(owner, boston):
    assert make(owner, boston, title="").status_code == 422                        # needs an activity or title
    assert make(owner, boston, title="x", start_time="12:00", end_time="11:00").status_code == 422
    assert make(owner, boston, title="x", date="2026-12-25").status_code == 422     # outside the trip


def test_viewers_cannot_draft(app, owner, boston):
    vic = join(app, owner, boston, "vic", "viewer")
    assert make(vic, boston, title="nope").status_code == 403


def test_promote_runs_rule_checks_and_removes_the_draft(owner, boston):
    snap = snapshot(owner, boston)
    newport = by_title(snap, "Newport")
    d = make(owner, boston, activity_id=newport["id"], date="2026-11-29", start_time="09:00", end_time="16:00").json()
    r = owner.post(f"/api/trips/{boston}/scratch/{d['id']}/promote", json={})
    assert r.status_code == 422 and r.json()["error"]["code"] == "placement_blocked"
    assert any(x["id"] == d["id"] for x in snapshot(owner, boston)["scratch"])  # still a draft
    r = owner.post(f"/api/trips/{boston}/scratch/{d['id']}/promote", json={"override_reason": "early start"})
    assert r.status_code == 201
    item = r.json()["item"]
    assert item["local_date"] == "2026-11-29" and item["local_start"] == "09:00:00" and item["local_end"] == "16:00:00"
    after = snapshot(owner, boston)
    assert not any(x["id"] == d["id"] for x in after["scratch"])
    assert any(i["id"] == item["id"] for i in after["items"])


def test_promote_free_text_creates_an_idea_and_can_keep_the_draft(owner, boston):
    d = make(owner, boston, title="Ice skating at the Frog Pond", start_time="18:30", end_time="20:00").json()
    r = owner.post(f"/api/trips/{boston}/scratch/{d['id']}/promote", json={"keep": True})
    assert r.status_code == 201 and r.json()["activity_created"] is True
    snap = snapshot(owner, boston)
    act = by_title(snap, "Ice skating")
    assert act["duration_min_minutes"] == 90 and act["status"] == "planned"
    assert any(x["id"] == d["id"] for x in snap["scratch"])


def test_drafts_survive_export_and_import(owner, boston):
    make(owner, boston, title="Maybe brunch", date="2026-11-28", start_time="10:00", end_time="11:00")
    data = owner.get(f"/api/trips/{boston}/export").json()
    assert [x["title"] for x in data["scratch"]] == ["Maybe brunch"]
    copy = owner.post("/api/trips/import", json=data).json()
    assert [x["title"] for x in snapshot(owner, copy["id"])["scratch"]] == ["Maybe brunch"]


def test_delete_draft(owner, boston):
    d = make(owner, boston, title="temp").json()
    assert owner.delete(f"/api/trips/{boston}/scratch/{d['id']}").status_code == 204
    assert snapshot(owner, boston)["scratch"] == []
