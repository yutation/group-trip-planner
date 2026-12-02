"""Forecast adapters and cache.

Network fetches only happen on explicit refresh (outside any DB transaction). Planning reads the cache,
so the app keeps working when the provider is down. Manual slot overrides live on the slot and are never
touched by a refresh.
"""
import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Protocol

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Settings
from ..db import utcnow
from ..engine.types import WeatherFacts
from ..engine.weather import classify_hours
from ..models import Activity, ForecastCache, TimeSlot, Trip

log = logging.getLogger("planner.weather")
HOURLY_FIELDS = ["temperature_2m", "precipitation_probability", "precipitation", "weather_code",
                 "wind_speed_10m", "cloud_cover"]
MAX_LOCATIONS = 12
STALE_AFTER = timedelta(hours=24)


class WeatherProvider(Protocol):
    name: str
    label: str
    url: str

    def fetch(self, lat: float, lon: float, start: date, end: date) -> list[dict]: ...


class ProviderError(Exception):
    pass


class OpenMeteo:
    name = "open-meteo"
    label = "Open-Meteo"
    url = "https://open-meteo.com/"
    endpoint = "https://api.open-meteo.com/v1/forecast"

    def __init__(self, timeout: float = 8.0, client: httpx.Client | None = None):
        self.timeout = timeout
        self.client = client

    def fetch(self, lat: float, lon: float, start: date, end: date) -> list[dict]:
        params = {"latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}", "hourly": ",".join(HOURLY_FIELDS),
                  "start_date": start.isoformat(), "end_date": end.isoformat(), "wind_speed_unit": "kmh"}
        try:
            client = self.client or httpx.Client(timeout=self.timeout)
            try:
                r = client.get(self.endpoint, params=params)
            finally:
                if self.client is None:
                    client.close()
        except httpx.HTTPError as e:
            raise ProviderError(f"Open-Meteo unreachable: {e.__class__.__name__}") from e
        if r.status_code != 200:
            reason = ""
            try:
                reason = r.json().get("reason", "")
            except ValueError:
                pass
            raise ProviderError(f"Open-Meteo returned {r.status_code}{': ' + reason if reason else ''}")
        hourly = r.json().get("hourly") or {}
        times = hourly.get("time") or []
        rows = []
        for idx, t in enumerate(times):
            row = {"time": datetime.fromisoformat(t).replace(tzinfo=timezone.utc).isoformat()}  # API default is GMT
            for f in HOURLY_FIELDS:
                vals = hourly.get(f) or []
                row[f] = vals[idx] if idx < len(vals) else None
            rows.append(row)
        return rows


def make_provider(settings: Settings) -> WeatherProvider | None:
    if settings.weather_provider == "open-meteo":
        return OpenMeteo(timeout=settings.weather_timeout_seconds)
    return None


@dataclass(frozen=True)
class Location:
    lat: float
    lon: float
    label: str

    @property
    def rounded(self) -> tuple[float, float]:
        return round(self.lat, 1), round(self.lon, 1)


def trip_range(trip: Trip) -> tuple[date, date]:
    # One day of margin on each side: trip-local evenings can fall on the next UTC day.
    return trip.start_date - timedelta(days=1), trip.end_date + timedelta(days=1)


def cache_key(provider: str, loc: Location, start: date, end: date) -> str:
    lat, lon = loc.rounded
    return f"{provider}:{lat:.1f}:{lon:.1f}:{start}:{end}"


def trip_locations(trip: Trip, activities: list[Activity]) -> list[Location]:
    """The base plus places of activities that aren't local (coastal vs inland forecasts can differ)."""
    seen: dict[tuple, Location] = {}
    if trip.base_lat is not None and trip.base_lon is not None:
        base = Location(trip.base_lat, trip.base_lon, trip.base_name or "base")
        seen[base.rounded] = base
    for a in activities:
        if a.archived or a.place is None or a.place.lat is None or a.place.lon is None:
            continue
        distances = {t.value for t in a.tags if t.dimension == "distance"}
        if distances and distances <= {"local"}:
            continue
        loc = Location(a.place.lat, a.place.lon, a.place.name)
        seen.setdefault(loc.rounded, loc)
        if len(seen) >= MAX_LOCATIONS:
            break
    return list(seen.values())


class WeatherLookup:
    """Read-only view over cached forecasts for one trip."""

    def __init__(self, trip: Trip, provider_name: str | None, rows: dict[str, ForecastCache], base: Location | None):
        self.trip, self.provider_name, self.rows, self.base = trip, provider_name, rows, base
        self.start, self.end = trip_range(trip)

    def _row_for(self, lat: float | None, lon: float | None) -> tuple[ForecastCache | None, str]:
        if self.provider_name is None:
            return None, ""
        if lat is not None and lon is not None:
            row = self.rows.get(cache_key(self.provider_name, Location(lat, lon, ""), self.start, self.end))
            if row is not None:
                return row, ""
        if self.base is not None:
            return self.rows.get(cache_key(self.provider_name, self.base, self.start, self.end)), self.base.label
        return None, ""

    def forecast(self, start_utc: datetime, end_utc: datetime, lat: float | None = None, lon: float | None = None) -> dict | None:
        row, _ = self._row_for(lat, lon)
        if row is None:
            return None
        hours = [h for h in row.payload.get("hours", [])
                 if start_utc <= datetime.fromisoformat(h["time"]) < end_utc]
        if not hours:
            return None
        summary = classify_hours(hours)
        summary.update({
            "source": row.payload.get("source", row.provider),
            "source_url": row.payload.get("source_url", ""),
            "fetched_at": row.fetched_at.isoformat(),
            "stale": utcnow() - row.fetched_at > STALE_AFTER,
            "location": row.payload.get("label", ""),
        })
        return summary

    def facts(self, start_utc: datetime, end_utc: datetime, slot: TimeSlot | None,
              lat: float | None = None, lon: float | None = None, location_label: str = "") -> WeatherFacts:
        fc = self.forecast(start_utc, end_utc, lat, lon)
        fc_cond = fc["condition"] if fc else None
        common = dict(forecast_condition=fc_cond,
                      precip_prob_max=fc.get("precip_prob_max") if fc else None,
                      temp_min=fc.get("temp_min") if fc else None,
                      temp_max=fc.get("temp_max") if fc else None,
                      wind_max=fc.get("wind_max") if fc else None,
                      location_label=location_label if fc and location_label else "")
        if slot is not None and slot.weather_override:
            return WeatherFacts(condition=slot.weather_override, source="override",
                                override_note=slot.weather_override_note, **common)
        if fc:
            return WeatherFacts(condition=fc_cond, source="forecast", **common)
        return WeatherFacts()


class WeatherService:
    def __init__(self, settings: Settings, provider: WeatherProvider | None = None):
        self.settings = settings
        self.provider = provider if provider is not None else make_provider(settings)
        self.last_error: str | None = None
        self.last_attempt: datetime | None = None

    def provider_for(self, trip: Trip) -> WeatherProvider | None:
        if (trip.settings or {}).get("weather_provider", "open-meteo") == "none":
            return None
        return self.provider

    def lookup(self, db: Session, trip: Trip, activities: list[Activity]) -> WeatherLookup:
        provider = self.provider_for(trip)
        locs = trip_locations(trip, activities)
        base = locs[0] if locs and trip.base_lat is not None else None
        if provider is None:
            return WeatherLookup(trip, None, {}, base)
        start, end = trip_range(trip)
        keys = [cache_key(provider.name, loc, start, end) for loc in locs]
        rows = {r.key: r for r in db.scalars(select(ForecastCache).where(ForecastCache.key.in_(keys)))} if keys else {}
        return WeatherLookup(trip, provider.name, rows, base)

    def refresh(self, write_session_factory, trip: Trip, activities: list[Activity], force: bool = False) -> dict:
        """Fetch forecasts for the trip's locations. Returns a status dict; never raises for provider errors."""
        provider = self.provider_for(trip)
        if provider is None:
            return {"provider": None, "fetched": 0, "skipped": 0, "errors": ["Weather provider is turned off."]}
        start, end = trip_range(trip)
        locs = trip_locations(trip, activities)
        if not locs:
            return {"provider": provider.name, "fetched": 0, "skipped": 0,
                    "errors": ["Set the trip's base location (latitude/longitude) to get forecasts."]}
        fetched, skipped, errors = 0, 0, []
        max_age = timedelta(minutes=self.settings.weather_cache_minutes if not force else 5)
        with write_session_factory() as db:
            existing = {r.key: r.fetched_at for r in db.scalars(
                select(ForecastCache).where(ForecastCache.key.in_([cache_key(provider.name, l, start, end) for l in locs])))}
            db.rollback()
        for loc in locs:
            key = cache_key(provider.name, loc, start, end)
            if key in existing and utcnow() - existing[key] < max_age:
                skipped += 1
                continue
            self.last_attempt = utcnow()
            try:
                hours = provider.fetch(loc.rounded[0], loc.rounded[1], start, end)
            except ProviderError as e:
                errors.append(f"{loc.label}: {e}")
                self.last_error = str(e)
                log.warning("weather fetch failed for %s: %s", loc.label, e)
                continue
            payload = {"hours": hours, "source": provider.label, "source_url": provider.url, "label": loc.label}
            with write_session_factory() as db:
                row = db.get(ForecastCache, key)
                if row is None:
                    db.add(ForecastCache(key=key, provider=provider.name, lat=loc.rounded[0], lon=loc.rounded[1],
                                         fetched_at=utcnow(), payload=payload))
                else:
                    row.fetched_at, row.payload = utcnow(), payload
                db.commit()
            fetched += 1
        if fetched and not errors:
            self.last_error = None
        return {"provider": provider.name, "fetched": fetched, "skipped": skipped, "errors": errors}
