"""Opening-hours checks. Missing or unverified data is reported as uncertain, never as open."""
from datetime import date, time

from .types import BLOCK, GOOD, INFO, WARN, ActivityFacts, HoursRule, Reason

C = "hours"


def _fmt(t: time | None) -> str:
    return t.strftime("%H:%M") if t else "?"


def _covers(rule: HoursRule, start: time, end: time) -> bool:
    if rule.closed or rule.opens is None or rule.closes is None:
        return False
    closes = rule.closes if rule.closes > rule.opens else time(23, 59, 59)  # treat past-midnight as end of day
    return rule.opens <= start and end <= closes


def _source(rule: HoursRule) -> str:
    return f" (source: {rule.source_url})" if rule.source_url else ""


def check_hours(activity: ActivityFacts, day: date, start: time, end: time, holidays: dict) -> list[Reason]:
    """Return hours-related reasons for doing `activity` on `day` between local `start` and `end`."""
    if activity.hours_policy == "not_applicable":
        return [Reason("hours_not_applicable", INFO, "No opening hours apply (e.g. public outdoor space).", C)]

    holiday = holidays.get(day)
    exceptions = [r for r in activity.hours if r.kind == "exception" and r.date == day]
    if exceptions:
        reasons = []
        for rule in exceptions:
            label = rule.label or holiday or day.isoformat()
            if rule.closed:
                if rule.verified:
                    reasons.append(Reason("closed_confirmed", BLOCK, f"Closed on {label} (verified){_source(rule)}.", C))
                else:
                    reasons.append(
                        Reason("closure_unverified", WARN, f"Reported closed on {label} — needs verification.", C)
                    )
            elif _covers(rule, start, end):
                if rule.verified:
                    reasons.append(Reason("open_verified", GOOD, f"Open {_fmt(rule.opens)}–{_fmt(rule.closes)} on {label} (verified).", C))
                else:
                    reasons.append(
                        Reason("holiday_hours_unverified", WARN,
                               f"Special hours {_fmt(rule.opens)}–{_fmt(rule.closes)} on {label} — needs verification.", C)
                    )
            else:
                sev = BLOCK if rule.verified else WARN
                code = "outside_hours" if rule.verified else "outside_hours_unverified"
                reasons.append(
                    Reason(code, sev, f"Outside {label} hours {_fmt(rule.opens)}–{_fmt(rule.closes)}"
                           f"{' (verified)' if rule.verified else ' (unverified)'}.", C)
                )
        return reasons

    weekly = [r for r in activity.hours if r.kind == "weekly"]
    if not weekly:
        msg = "Opening hours unknown — check before going."
        if holiday:
            msg = f"Opening hours unknown, and {holiday} may change them — check before going."
        return [Reason("hours_unknown", WARN, msg, C)]

    todays = [r for r in weekly if r.weekday == day.weekday()]
    all_verified = all(r.verified for r in todays) if todays else all(r.verified for r in weekly)
    if not todays or all(r.closed for r in todays):
        sev, code = (BLOCK, "closed_weekday") if all_verified else (WARN, "closed_weekday_unverified")
        return [Reason(code, sev, f"Normally closed on {day.strftime('%A')}s{'' if all_verified else ' (unverified)'}.", C)]

    covering = [r for r in todays if _covers(r, start, end)]
    if not covering:
        span = ", ".join(f"{_fmt(r.opens)}–{_fmt(r.closes)}" for r in todays if not r.closed)
        sev, code = (BLOCK, "outside_hours") if all_verified else (WARN, "outside_hours_unverified")
        return [Reason(code, sev, f"Outside normal hours ({span}){'' if all_verified else ' (unverified)'}.", C)]

    rule = covering[0]
    if holiday:
        return [Reason("holiday_hours_unknown", WARN,
                       f"Normal hours are {_fmt(rule.opens)}–{_fmt(rule.closes)}, but {holiday} hours are not confirmed.", C)]
    if rule.verified:
        return [Reason("open_verified", GOOD, f"Open {_fmt(rule.opens)}–{_fmt(rule.closes)} (verified).", C)]
    return [Reason("hours_unverified", INFO, f"Usually open {_fmt(rule.opens)}–{_fmt(rule.closes)} (not verified).", C)]
