"""Optional geocoding behind an adapter, with a DB cache and a global rate limit.

Disabled by default (TP_GEOCODER=none). Nominatim's usage policy allows at most 1 request/second and
requires an identifying User-Agent; results are cached so repeated lookups never hit the network.
"""
import threading
import time

import httpx
from sqlalchemy.orm import Session

from ..config import Settings
from ..db import utcnow
from ..errors import ApiError
from ..models import GeocodeCache


class Geocoder:
    def __init__(self, settings: Settings, client: httpx.Client | None = None):
        self.settings = settings
        self.provider = settings.geocoder
        self.client = client
        self._lock = threading.Lock()
        self._last = 0.0

    @property
    def enabled(self) -> bool:
        return self.provider == "nominatim"

    def search(self, db: Session, query: str) -> list[dict]:
        q = " ".join(query.split())[:200]
        if not q:
            return []
        if not self.enabled:
            raise ApiError(503, "geocoder_disabled", "Address lookup is turned off. Enter latitude/longitude by hand.")
        key = f"{self.provider}:{q.lower()}"
        cached = db.get(GeocodeCache, key)
        if cached is not None:
            return cached.results
        with self._lock:  # one request at a time, spaced out
            wait = self.settings.geocoder_min_interval_seconds - (time.monotonic() - self._last)
            if wait > 0:
                time.sleep(wait)
            try:
                client = self.client or httpx.Client(timeout=8.0)
                try:
                    r = client.get("https://nominatim.openstreetmap.org/search",
                                   params={"q": q, "format": "jsonv2", "limit": 5},
                                   headers={"User-Agent": self.settings.geocoder_user_agent})
                finally:
                    if self.client is None:
                        client.close()
            except httpx.HTTPError as e:
                raise ApiError(502, "geocoder_unavailable", "Address lookup is unavailable right now.") from e
            finally:
                self._last = time.monotonic()
        if r.status_code != 200:
            raise ApiError(502, "geocoder_unavailable", f"Address lookup failed ({r.status_code}).")
        results = [{"name": x.get("display_name", ""), "lat": float(x["lat"]), "lon": float(x["lon"]),
                    "source": "OpenStreetMap Nominatim"} for x in r.json() if "lat" in x and "lon" in x]
        db.add(GeocodeCache(key=key, provider=self.provider, fetched_at=utcnow(), results=results))
        db.commit()
        return results
