"""Constraint matching and ranking.

`evaluate_placement` checks one activity at one concrete time window.
`recommend_for_slot` finds the best free window in a slot for every candidate and ranks them.
Both return explanations (Reason objects), not just scores.
"""
import math
from collections.abc import Callable
from datetime import date, datetime, time, timedelta

from .hours import check_hours
from .types import (
    BLOCK,
    BLOCKED,
    DEFAULT_WEIGHTS,
    ELIGIBLE,
    GOOD,
    INFO,
    WARN,
    WARNING,
    ActivityFacts,
    ConstraintFacts,
    Evaluation,
    PlacedItem,
    Reason,
    SlotFacts,
    TripFacts,
    WeatherFacts,
)
from .weather import weather_fit

DISTANCE_BASE = {"local": 1.0, "nearby": 0.7, "daytrip": 0.4}
PRIORITY_SCORE = {"must_do": 1.0, "preferred": 0.7, "optional": 0.4}
PACE_LIMIT_MIN = {"relaxed": 6 * 60, "moderate": 9 * 60, "packed": 12 * 60}
DEFAULT_DURATION_MIN = 60
FULL_DAY_MIN = 6 * 60

# Constraint kinds the engine understands. Unknown kinds are reported, not silently dropped.
CONSTRAINT_KINDS = {
    "distance_class_in": "Activity distance class must be one of the listed classes",
    "environment_in": "Activity environment must be one of the listed values",
    "category_in": "Activity must have one of the listed categories",
    "category_not_in": "Activity must not have any of the listed categories",
    "indoor_preferred": "Prefer indoor activities",
    "outdoor_preferred": "Prefer outdoor activities",
    "must_finish_by": "Finish by a time (value: {time: 'HH:MM' or null, buffer_minutes})",
    "earliest_start": "Do not start before a time (value: {time: 'HH:MM'})",
    "not_on_holiday": "Avoid the trip's listed holidays",
    "requires_car": "Needs a car",
    "minimum_group_size": "Needs at least N trip members (value: N)",
    "weather_dry": "Needs dry weather",
    "max_duration_minutes": "Activity must fit within N minutes (value: N)",
    "exclusive_with": "Cannot be on the same day as the listed activities (value: [activity ids])",
    "fixed_commitment": "A fixed commitment; keep its time",
}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _hm(t: time) -> str:
    return t.strftime("%H:%M")


def _parse_time(value) -> time | None:
    if isinstance(value, time):
        return value
    if isinstance(value, str) and value:
        try:
            return time.fromisoformat(value)
        except ValueError:
            return None
    return None


def normalized_weights(weights: dict | None) -> dict[str, float]:
    w = {k: max(0.0, float((weights or {}).get(k, v))) for k, v in DEFAULT_WEIGHTS.items()}
    total = sum(w.values())
    if total <= 0:
        return dict(DEFAULT_WEIGHTS)
    return {k: v / total for k, v in w.items()}


def applicable_constraints(
    constraints: list[ConstraintFacts], activity: ActivityFacts, day: date, slot: SlotFacts | None
) -> list[ConstraintFacts]:
    out = []
    for c in constraints:
        if c.scope == "trip" or (c.scope == "date" and c.scope_date == day):
            out.append(c)
        elif c.scope == "slot" and slot is not None and c.slot_id == slot.id:
            out.append(c)
        elif c.scope == "activity" and c.activity_id == activity.id:
            out.append(c)
    return out


def _deadline(c: ConstraintFacts, day: date, tz) -> tuple[datetime | None, int]:
    value = c.value if isinstance(c.value, dict) else {"time": c.value}
    buffer = int(value.get("buffer_minutes") or 0)
    t = _parse_time(value.get("time"))
    if t is None:
        return None, buffer
    return datetime.combine(day, t, tzinfo=tz) - timedelta(minutes=buffer), buffer


def _scope_label(c: ConstraintFacts) -> str:
    return {"trip": "trip rule", "date": "day rule", "slot": "time-slot rule", "activity": "activity rule"}.get(c.scope, "rule")


def check_constraints(
    trip: TripFacts,
    activity: ActivityFacts,
    day: date,
    start: datetime,
    end: datetime,
    slot: SlotFacts | None,
    constraints: list[ConstraintFacts],
    weather: WeatherFacts,
    items: list[PlacedItem],
) -> tuple[list[Reason], float]:
    """Hard constraints produce block reasons; soft ones adjust the score. Returns (reasons, adjustment)."""
    reasons: list[Reason] = []
    adjust = 0.0
    tz = start.tzinfo

    def violated(c: ConstraintFacts, code: str, message: str, penalty: float = 0.1):
        nonlocal adjust
        note = f" ({c.note})" if c.note else ""
        if c.strength == "hard":
            reasons.append(Reason(code, BLOCK, f"{message}{note} — {_scope_label(c)}.", "constraint"))
        else:
            adjust -= penalty
            reasons.append(Reason(code + "_soft", INFO, f"{message}{note} — preference, lowers ranking.", "constraint"))

    def satisfied(c: ConstraintFacts, message: str, bonus: float = 0.05):
        nonlocal adjust
        if c.strength == "soft":
            adjust += bonus
            reasons.append(Reason("preference_met", GOOD, message, "constraint"))

    for c in applicable_constraints(constraints, activity, day, slot):
        values = c.value if isinstance(c.value, list) else ([c.value] if c.value else [])
        kind = c.kind
        if kind == "distance_class_in":
            if not activity.distances:
                reasons.append(Reason("distance_unknown", WARN, "Distance class not set, so the distance rule can't be checked.", "constraint"))
            elif activity.distances & set(values):
                satisfied(c, f"Matches preferred distance ({', '.join(values)}).")
            else:
                violated(c, "distance_not_allowed",
                         f"{'/'.join(sorted(activity.distances))} trip, but only {', '.join(values)} allowed", 0.15)
        elif kind in ("environment_in", "indoor_preferred", "outdoor_preferred"):
            allowed = set(values) if kind == "environment_in" else ({"indoor", "mixed"} if kind == "indoor_preferred" else {"outdoor", "mixed"})
            if not activity.environments:
                reasons.append(Reason("environment_unknown", INFO, "Indoor/outdoor not set.", "constraint"))
            elif activity.environments & allowed:
                satisfied(c, f"Matches {'indoor' if kind == 'indoor_preferred' else 'outdoor' if kind == 'outdoor_preferred' else '/'.join(sorted(allowed))} preference.")
            else:
                violated(c, "environment_mismatch", f"{'/'.join(sorted(activity.environments))} activity, but {'/'.join(sorted(allowed))} wanted")
        elif kind == "category_in":
            if activity.categories & set(values):
                satisfied(c, f"Matches category ({', '.join(values)}).")
            else:
                violated(c, "category_mismatch", f"Not in categories {', '.join(values)}")
        elif kind == "category_not_in":
            bad = activity.categories & set(values)
            if bad:
                violated(c, "category_excluded", f"Category {', '.join(sorted(bad))} is excluded")
        elif kind == "must_finish_by":
            deadline, buffer = _deadline(c, day, tz)
            if deadline is None:
                long = (activity.duration_min or DEFAULT_DURATION_MIN) > 180
                reasons.append(Reason("deadline_unknown", WARN if long else INFO,
                                      f"Must finish by a time that isn't set yet{f' ({c.note})' if c.note else ''}"
                                      f"{f'; keep a {buffer}-minute buffer' if buffer else ''}.", "constraint"))
            elif end > deadline:
                violated(c, "deadline_exceeded", f"Ends {_hm(end.timetz())}, after the {_hm(deadline.timetz())} cutoff"
                                                 f"{f' (includes {buffer} min buffer)' if buffer else ''}", 0.3)
        elif kind == "earliest_start":
            t = _parse_time(c.value.get("time") if isinstance(c.value, dict) else c.value)
            if t and start.timetz().replace(tzinfo=None) < t:
                violated(c, "too_early", f"Starts before {_hm(t)}")
        elif kind == "not_on_holiday":
            if day in trip.holidays:
                violated(c, "holiday_conflict", f"{day:%b %d} is {trip.holidays[day]}")
        elif kind == "requires_car":
            if trip.car_available is False:
                violated(c, "car_unavailable", "Needs a car, and no car is available")
            elif trip.car_available is None:
                reasons.append(Reason("car_unconfirmed", WARN, "Needs a car; car availability is not confirmed.", "constraint"))
        elif kind == "minimum_group_size":
            try:
                need = int(c.value)
            except (TypeError, ValueError):
                need = 0
            if need and trip.member_count < need:
                violated(c, "group_too_small", f"Needs {need} people; the trip has {trip.member_count} members")
        elif kind == "weather_dry":
            if weather.condition in ("rain", "snow"):
                violated(c, "needs_dry_weather", f"Needs dry weather; planning weather is {weather.condition.replace('_', ' ')}", 0.2)
            elif weather.condition in ("light_rain", "unknown"):
                reasons.append(Reason("dry_weather_uncertain", WARN, "Needs dry weather; weather is uncertain.", "constraint"))
        elif kind == "max_duration_minutes":
            try:
                limit = int(c.value)
            except (TypeError, ValueError):
                limit = 0
            if limit and (end - start) > timedelta(minutes=limit):
                violated(c, "too_long", f"Longer than {limit} minutes")
        elif kind == "exclusive_with":
            same_day = [i for i in items if i.activity_id in set(values) and i.start.date() == day]
            if same_day:
                violated(c, "exclusive_conflict", f"Can't be on the same day as {same_day[0].title}")
        elif kind == "fixed_commitment":
            reasons.append(Reason("fixed_commitment", INFO, f"Fixed commitment{f': {c.note}' if c.note else ''}.", "constraint"))
        else:
            reasons.append(Reason("unsupported_constraint", INFO, f"Rule type '{kind}' is not understood by the planner and was not checked.", "constraint"))
    return reasons, adjust


def _duration_target(activity: ActivityFacts) -> tuple[int, int, bool]:
    """(min, preferred, known) duration in minutes."""
    dmin, dmax = activity.duration_min, activity.duration_max
    if dmin is None and dmax is None:
        return DEFAULT_DURATION_MIN, DEFAULT_DURATION_MIN, False
    dmin = dmin if dmin is not None else dmax
    dmax = dmax if dmax is not None else dmin
    return dmin, max(dmin, (dmin + dmax) // 2), True


def _distance_component(
    activity: ActivityFacts, window_minutes: int, slot: SlotFacts | None, trip: TripFacts, day_items: list[PlacedItem]
) -> tuple[float, list[Reason]]:
    reasons: list[Reason] = []
    if activity.distances:
        base = max(DISTANCE_BASE.get(d, 0.6) for d in activity.distances)
        if "daytrip" in activity.distances and window_minutes >= FULL_DAY_MIN:
            base = max(base, 0.85)
            reasons.append(Reason("daytrip_fits_full_day", GOOD, "Day trip fits a long time window.", "distance"))
        elif "daytrip" in activity.distances and "local" not in activity.distances:
            reasons.append(Reason("daytrip_short_window", INFO, "Day trip — works best in a full-day window.", "distance"))
    else:
        base = 0.6
        reasons.append(Reason("distance_class_unknown", INFO, "Distance from base not set.", "distance"))

    coords = [(i.lat, i.lon) for i in day_items if i.lat is not None and i.lon is not None]
    if activity.lat is not None and activity.lon is not None and coords:
        avg = sum(haversine_km(activity.lat, activity.lon, la, lo) for la, lo in coords) / len(coords)
        prox = 1 / (1 + avg / 5)
        base = 0.6 * base + 0.4 * prox
        reasons.append(Reason("proximity", GOOD if avg < 3 else INFO,
                              f"About {avg:.1f} km (straight line) from the day's other plans.", "distance"))
    return base, reasons


def _interest_component(activity: ActivityFacts) -> tuple[float, list[Reason]]:
    if not activity.votes:
        return 0.5, [Reason("no_votes", INFO, "No votes yet.", "interest")]
    pts = {"like": 1.0, "neutral": 0.5, "skip": 0.0}
    score = sum(pts.get(v, 0.5) for v in activity.votes) / len(activity.votes)
    likes, skips = activity.votes.count("like"), activity.votes.count("skip")
    parts = [f"{likes} like" if likes else "", f"{skips} skip" if skips else ""]
    text = ", ".join(p for p in parts if p) or "only neutral votes"
    sev = GOOD if score >= 0.7 else WARN if score < 0.3 else INFO
    return score, [Reason("group_interest", sev, f"Group interest: {text}.", "interest")]


def evaluate_placement(
    trip: TripFacts,
    activity: ActivityFacts,
    start: datetime,
    end: datetime,
    slot: SlotFacts | None,
    weather: WeatherFacts,
    constraints: list[ConstraintFacts],
    items: list[PlacedItem],
    exclude_item_id: str | None = None,
    window_minutes: int | None = None,
) -> Evaluation:
    """Evaluate doing `activity` from `start` to `end` (aware datetimes, trip timezone)."""
    tz = start.tzinfo
    day = start.date()
    others = [i for i in items if i.id != exclude_item_id]
    day_items = [i for i in others if i.start.astimezone(tz).date() == day]
    reasons: list[Reason] = []

    # Hours (hard when verified closed, otherwise a warning).
    reasons += check_hours(activity, day, start.timetz().replace(tzinfo=None), end.timetz().replace(tzinfo=None), trip.holidays)

    # Slot rules.
    if slot is not None:
        if slot.is_locked:
            reasons.append(Reason("slot_locked", BLOCK, f"{slot.name or 'This time slot'} is locked.", "schedule"))
        if slot.allowed_distance_classes and activity.distances and not (activity.distances & set(slot.allowed_distance_classes)):
            reasons.append(Reason("distance_not_allowed", BLOCK,
                                  f"{'/'.join(sorted(activity.distances))} trip, but {slot.name or 'this slot'} only allows "
                                  f"{', '.join(slot.allowed_distance_classes)}.", "distance"))
        base_lat = slot.base_lat if slot.base_lat is not None else trip.base_lat
        base_lon = slot.base_lon if slot.base_lon is not None else trip.base_lon
        if slot.max_radius_km and None not in (base_lat, base_lon, activity.lat, activity.lon):
            km = haversine_km(base_lat, base_lon, activity.lat, activity.lon)
            if km > slot.max_radius_km:
                reasons.append(Reason("outside_radius", BLOCK,
                                      f"About {km:.0f} km away; {slot.name or 'this slot'} allows {slot.max_radius_km:.0f} km.", "distance"))

    # Overlaps.
    for i in others:
        if i.start < end and start < i.end:
            if i.locked:
                reasons.append(Reason("overlaps_locked", BLOCK, f"Overlaps locked plan “{i.title}”.", "schedule"))
            else:
                reasons.append(Reason("overlaps_item", WARN, f"Overlaps “{i.title}”.", "schedule"))

    # Daily active hours.
    if trip.daily_start and start.timetz().replace(tzinfo=None) < trip.daily_start:
        reasons.append(Reason("outside_active_hours", WARN, f"Starts before the group's usual {_hm(trip.daily_start)} start.", "schedule"))
    if trip.daily_end and end.timetz().replace(tzinfo=None) > trip.daily_end and end.date() == day:
        reasons.append(Reason("outside_active_hours", WARN, f"Ends after the group's usual {_hm(trip.daily_end)} finish.", "schedule"))

    # Requirements.
    if "car_or_transit_plan" in activity.requirements:
        if trip.car_available or trip.transit_plan_confirmed:
            reasons.append(Reason("transport_ok", GOOD, "Transport plan confirmed.", "constraint"))
        else:
            reasons.append(Reason("transport_unconfirmed", WARN, "Needs a car or transit plan — not confirmed yet.", "constraint"))

    weather_score, weather_reasons = weather_fit(activity, weather)
    reasons += weather_reasons
    c_reasons, adjust = check_constraints(trip, activity, day, start, end, slot, constraints, weather, others)
    reasons += c_reasons

    # Schedule fit.
    dmin, dpref, known = _duration_target(activity)
    length = int((end - start).total_seconds() // 60)
    window = window_minutes if window_minutes is not None else length
    if not known:
        schedule = 0.6
        reasons.append(Reason("duration_unknown", INFO, f"Duration not estimated; assuming {DEFAULT_DURATION_MIN} min.", "schedule"))
    elif length < dmin:
        schedule = 0.3
        reasons.append(Reason("shorter_than_estimate", WARN, f"{length} min planned; estimate is at least {dmin} min.", "schedule"))
    else:
        schedule = 1.0 if window >= dpref + trip.buffer_minutes else 0.75
        reasons.append(Reason("fits_time", GOOD, f"Fits: needs {dmin}–{activity.duration_max or dmin} min (estimate).", "schedule"))

    distance, d_reasons = _distance_component(activity, window, slot, trip, day_items)
    reasons += d_reasons
    interest, i_reasons = _interest_component(activity)
    reasons += i_reasons
    priority = PRIORITY_SCORE.get(activity.priority, 0.4)
    if activity.priority == "must_do":
        reasons.append(Reason("must_do", GOOD, "Marked must-do.", "priority"))

    # Pacing and variety.
    day_minutes = sum(int((i.end - i.start).total_seconds() // 60) for i in day_items)
    limit = PACE_LIMIT_MIN.get(trip.pace, PACE_LIMIT_MIN["moderate"])
    if day_minutes + length > limit:
        adjust -= 0.05
        reasons.append(Reason("busy_day", WARN, f"Day would have {(day_minutes + length) / 60:.1f} h planned ({trip.pace} pace aims for ≤ {limit // 60} h).", "pacing"))
    repeats = sorted({c for i in day_items for c in i.categories} & activity.categories)
    if repeats:
        adjust -= 0.05
        reasons.append(Reason("repeat_category", INFO, f"Another {', '.join(repeats)} activity is already planned that day.", "pacing"))

    components = {"weather": weather_score, "interest": interest, "distance": distance, "priority": priority, "schedule": schedule}
    weights = normalized_weights(trip.weights)
    total = sum(weights[k] * components[k] for k in weights) + adjust
    score = round(max(0.0, min(1.0, total)) * 100, 1)

    severities = {r.severity for r in reasons}
    status = BLOCKED if BLOCK in severities else WARNING if WARN in severities else ELIGIBLE
    return Evaluation(activity.id, status, score, {k: round(v, 3) for k, v in components.items()}, reasons, start, end)


def free_gaps(slot: SlotFacts, items: list[PlacedItem], until: datetime | None = None) -> list[tuple[datetime, datetime]]:
    end_limit = min(slot.end, until) if until else slot.end
    gaps, cursor = [], slot.start
    for i in sorted((i for i in items if i.start < end_limit and slot.start < i.end), key=lambda i: i.start):
        if i.start > cursor:
            gaps.append((cursor, min(i.start, end_limit)))
        cursor = max(cursor, i.end)
    if cursor < end_limit:
        gaps.append((cursor, end_limit))
    return gaps


def recommend_for_slot(
    trip: TripFacts,
    slot: SlotFacts,
    activities: list[ActivityFacts],
    weather_for: Callable[[ActivityFacts], WeatherFacts],
    constraints: list[ConstraintFacts],
    items: list[PlacedItem],
    scheduled_activity_ids: set[str] | None = None,
) -> list[Evaluation]:
    """Rank all non-archived activities for `slot`. Never moves or changes existing items."""
    scheduled = scheduled_activity_ids or set()
    results: list[Evaluation] = []
    for activity in activities:
        if activity.archived:
            continue
        dmin, dpref, _ = _duration_target(activity)
        # Keep the proposal before any hard, known deadline that applies.
        hard_deadlines = []
        for c in applicable_constraints(constraints, activity, slot.date, slot):
            if c.kind == "must_finish_by" and c.strength == "hard":
                dl, _ = _deadline(c, slot.date, slot.start.tzinfo)
                if dl:
                    hard_deadlines.append(dl)
        gaps = free_gaps(slot, items, min(hard_deadlines) if hard_deadlines else None)
        need = dmin + trip.buffer_minutes
        fitting = [g for g in gaps if (g[1] - g[0]) >= timedelta(minutes=dmin)]
        extra: list[Reason] = []
        if fitting:
            g_start, g_end = fitting[0]
            g_len = int((g_end - g_start).total_seconds() // 60)
            start = g_start
            end = start + timedelta(minutes=min(dpref, g_len))
            window = g_len
            if g_len < need:
                extra.append(Reason("tight_fit", WARN, f"Only {g_len} min free; with a {trip.buffer_minutes}-min buffer this is tight.", "schedule"))
        else:
            largest = max(gaps, key=lambda g: g[1] - g[0]) if gaps else (slot.start, slot.start)
            g_len = int((largest[1] - largest[0]).total_seconds() // 60)
            start = largest[0]
            end = start + timedelta(minutes=dmin)
            window = g_len
            extra.append(Reason("insufficient_time", BLOCK,
                                f"Needs at least {dmin} min, but only {g_len} min is free in {slot.name or 'this slot'}.", "schedule"))
        ev = evaluate_placement(trip, activity, start, end, slot, weather_for(activity), constraints, items, window_minutes=window)
        # The proposal deliberately runs past the free window when nothing fits; drop the duplicate overlap noise.
        if not fitting:
            ev.reasons = [r for r in ev.reasons if r.code not in ("overlaps_item", "overlaps_locked", "shorter_than_estimate")]
        ev.reasons = extra + ev.reasons
        if activity.id in scheduled:
            ev.score = round(max(0.0, ev.score - 30), 1)
            ev.reasons.insert(0, Reason("already_scheduled", INFO, "Already in the itinerary.", "schedule"))
        severities = {r.severity for r in ev.reasons}
        ev.status = BLOCKED if BLOCK in severities else WARNING if WARN in severities else ELIGIBLE
        results.append(ev)

    order = {ELIGIBLE: 0, WARNING: 1, BLOCKED: 2}
    results.sort(key=lambda e: (order[e.status] if e.status == BLOCKED else 0, -e.score))
    return results
