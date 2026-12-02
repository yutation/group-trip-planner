"""Unit tests for the pure matching engine (no database)."""
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from app.engine.evaluate import evaluate_placement, free_gaps, recommend_for_slot
from app.engine.hours import check_hours
from app.engine.types import (
    ActivityFacts,
    ConstraintFacts,
    HoursRule,
    PlacedItem,
    SlotFacts,
    TripFacts,
    WeatherFacts,
)
from app.engine.weather import classify_hours, weather_fit

TZ = ZoneInfo("America/New_York")
THX = date(2026, 11, 26)
HOL = {THX: "Thanksgiving Day"}


def dt(d, h, m=0):
    return datetime.combine(d, time(h, m), tzinfo=TZ)


def trip(**kw):
    base = dict(timezone="America/New_York", start_date=date(2026, 11, 25), end_date=date(2026, 11, 29), holidays=HOL)
    base.update(kw)
    return TripFacts(**base)


def act(**kw):
    base = dict(id="a", title="Thing", duration_min=60, duration_max=90, environments=frozenset({"outdoor"}),
                distances=frozenset({"local"}))
    base.update(kw)
    return ActivityFacts(**base)


def slot(d, h1, h2, **kw):
    return SlotFacts(id=kw.pop("id", "s"), date=d, start=dt(d, h1), end=dt(d, h2), name=kw.pop("name", "Slot"), **kw)


# ---------- hours ----------

def codes(reasons):
    return [r.code for r in reasons]


def test_hours_unknown_is_a_warning_not_open():
    r = check_hours(act(), date(2026, 11, 27), time(10), time(11), HOL)
    assert codes(r) == ["hours_unknown"] and r[0].severity == "warn"


def test_holiday_with_only_weekly_hours_is_uncertain():
    weekly = tuple(HoursRule(kind="weekly", weekday=wd, opens=time(10), closes=time(17), verification_status="verified",
                             source_url="https://x") for wd in range(7))
    a = act(hours=weekly, hours_policy="scheduled")
    assert codes(check_hours(a, date(2026, 11, 27), time(11), time(12), HOL)) == ["open_verified"]
    r = check_hours(a, THX, time(11), time(12), HOL)
    assert codes(r) == ["holiday_hours_unknown"] and r[0].severity == "warn"


def test_unverified_closure_warns_and_verified_closure_blocks():
    unverified = act(hours=(HoursRule(kind="exception", date=THX, closed=True, label="Thanksgiving Day"),))
    r = check_hours(unverified, THX, time(10), time(12), HOL)
    assert codes(r) == ["closure_unverified"] and r[0].severity == "warn"
    verified = act(hours=(HoursRule(kind="exception", date=THX, closed=True, verification_status="verified",
                                    source_url="https://example.org"),))
    r = check_hours(verified, THX, time(10), time(12), HOL)
    assert codes(r) == ["closed_confirmed"] and r[0].severity == "block"


def test_not_applicable_hours():
    assert codes(check_hours(act(hours_policy="not_applicable"), THX, time(9), time(10), HOL)) == ["hours_not_applicable"]


# ---------- weather ----------

def test_classify_hours():
    rain = [{"precipitation_probability": 80, "precipitation": 0.8, "weather_code": 61}] * 3
    assert classify_hours(rain)["condition"] == "rain"
    dry = [{"precipitation_probability": 5, "precipitation": 0, "weather_code": 0, "cloud_cover": 5}] * 3
    assert classify_hours(dry)["condition"] == "clear"
    assert classify_hours([])["condition"] == "unknown"


def test_weather_fit_and_override_disagreement():
    a = act(weather_suitability="dry_only")
    score, reasons = weather_fit(a, WeatherFacts(condition="rain", source="forecast"))
    assert score < 0.2 and "weather_poor_fit" in codes(reasons)
    score, reasons = weather_fit(a, WeatherFacts(condition="cloudy", source="override", forecast_condition="rain"))
    assert score >= 0.9 and "weather_override_differs" in codes(reasons)
    score, reasons = weather_fit(act(environments=frozenset({"indoor"})), WeatherFacts(condition="rain", source="forecast"))
    assert score == 1.0


# ---------- constraints ----------

def test_hard_distance_rule_blocks_and_soft_rule_only_ranks():
    day = date(2026, 11, 29)
    newport = act(id="newport", distances=frozenset({"daytrip"}), duration_min=420, duration_max=600)
    hard = ConstraintFacts(id="c1", scope="date", scope_date=day, kind="distance_class_in", strength="hard", value=["local"])
    ev = evaluate_placement(trip(), newport, dt(day, 9), dt(day, 16), slot(day, 9, 17), WeatherFacts(), [hard], [])
    assert ev.status == "blocked"
    assert any(r.code == "distance_not_allowed" and r.overridable for r in ev.reasons)
    soft = ConstraintFacts(id="c2", scope="date", scope_date=day, kind="distance_class_in", strength="soft", value=["local"])
    ev2 = evaluate_placement(trip(), newport, dt(day, 9), dt(day, 16), slot(day, 9, 17), WeatherFacts(), [soft], [])
    assert ev2.status != "blocked" and "distance_not_allowed_soft" in codes(ev2.reasons)


def test_unknown_deadline_is_flagged_and_known_deadline_blocks():
    day = date(2026, 11, 29)
    unknown = ConstraintFacts(id="c", scope="date", scope_date=day, kind="must_finish_by", strength="hard",
                              value={"time": None, "buffer_minutes": 180})
    ev = evaluate_placement(trip(), act(duration_min=240, duration_max=240), dt(day, 9), dt(day, 13), None,
                            WeatherFacts(), [unknown], [])
    assert any(r.code == "deadline_unknown" and r.severity == "warn" for r in ev.reasons)
    known = ConstraintFacts(id="c", scope="date", scope_date=day, kind="must_finish_by", strength="hard",
                            value={"time": "17:00", "buffer_minutes": 120})
    ev = evaluate_placement(trip(), act(), dt(day, 14), dt(day, 15, 30), None, WeatherFacts(), [known], [])
    assert "deadline_exceeded" in ev.block_codes


def test_overlap_with_locked_item_blocks():
    day = date(2026, 11, 26)
    locked = PlacedItem(id="i1", activity_id="g", title="Gathering", start=dt(day, 14), end=dt(day, 21), locked=True)
    ev = evaluate_placement(trip(), act(), dt(day, 15), dt(day, 16), None, WeatherFacts(), [], [locked])
    assert "overlaps_locked" in ev.block_codes


def test_unsupported_constraint_is_reported():
    day = date(2026, 11, 27)
    c = ConstraintFacts(id="c", scope="trip", kind="moon_phase", strength="hard", value="full")
    ev = evaluate_placement(trip(), act(), dt(day, 10), dt(day, 11), None, WeatherFacts(), [c], [])
    assert "unsupported_constraint" in codes(ev.reasons) and ev.status != "blocked"


# ---------- recommendations ----------

def test_free_gaps_and_ranking_respect_existing_items():
    day = date(2026, 11, 27)
    s = slot(day, 9, 12)
    busy = PlacedItem(id="i", activity_id="x", title="Busy", start=dt(day, 9), end=dt(day, 10, 30))
    assert free_gaps(s, [busy]) == [(dt(day, 10, 30), dt(day, 12))]

    short = act(id="short", duration_min=60, duration_max=60, priority="must_do", votes=("like", "like"))
    long = act(id="long", duration_min=240, duration_max=300)
    rain_ok = act(id="indoor", environments=frozenset({"indoor"}), duration_min=60, duration_max=90)
    results = recommend_for_slot(trip(), s, [long, short, rain_ok], lambda a: WeatherFacts(condition="rain", source="forecast"),
                                 [], [busy])
    ids = [e.activity_id for e in results]
    assert ids[-1] == "long" and results[-1].status == "blocked"
    assert "insufficient_time" in results[-1].block_codes
    assert results[0].start == dt(day, 10, 30)  # placed in the free gap, existing item untouched
    assert all(e.reasons for e in results)
