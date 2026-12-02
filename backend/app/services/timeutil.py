"""Wall-clock <-> UTC conversion in a trip's IANA timezone, with DST checks."""
from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

from ..errors import ApiError


def tz(name: str) -> ZoneInfo:
    return ZoneInfo(name)


def local_dt(d: date, t: time, tz_name: str) -> datetime:
    """Aware datetime for wall-clock d+t in tz_name. Rejects times skipped by a DST change.

    Ambiguous times (clocks set back) resolve to the first occurrence (fold=0).
    """
    zone = ZoneInfo(tz_name)
    naive = datetime.combine(d, t)
    aware = naive.replace(tzinfo=zone)
    if aware.astimezone(timezone.utc).astimezone(zone).replace(tzinfo=None) != naive:
        raise ApiError(422, "nonexistent_local_time",
                       f"{d} {t.strftime('%H:%M')} doesn't exist in {tz_name} (daylight saving change).")
    return aware


def to_utc(d: date, t: time, tz_name: str) -> datetime:
    return local_dt(d, t, tz_name).astimezone(timezone.utc)


def to_local(dt: datetime, tz_name: str) -> datetime:
    return dt.astimezone(ZoneInfo(tz_name))
