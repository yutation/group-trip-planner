import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import Base
from app.main import create_app
from app.models import User
from app.security import hash_password, invite_limiter, login_limiter

REPO = Path(__file__).resolve().parents[2]
SEED = REPO / "seed" / "boston_thanksgiving_2026.json"


class FakeWeather:
    """Deterministic forecast: rain all day on `rain_dates`, otherwise clear."""

    name = "fake"
    label = "Fake forecast"
    url = "https://example.invalid/"

    def __init__(self, rain_dates=(), fail=False):
        self.rain_dates = set(rain_dates)
        self.fail = fail
        self.calls = 0

    def fetch(self, lat, lon, start, end):
        from app.services.weather import ProviderError

        self.calls += 1
        if self.fail:
            raise ProviderError("provider down")
        rows = []
        t = datetime.combine(start, datetime.min.time(), tzinfo=timezone.utc)
        while t.date() <= end:
            rain = t.date() in self.rain_dates
            rows.append({"time": t.isoformat(), "temperature_2m": 8.0, "precipitation_probability": 90 if rain else 5,
                         "precipitation": 1.5 if rain else 0.0, "weather_code": 63 if rain else 0,
                         "wind_speed_10m": 12.0, "cloud_cover": 100 if rain else 10})
            t += timedelta(hours=1)
        return rows


@pytest.fixture
def weather():
    return FakeWeather()


@pytest.fixture
def app(tmp_path, weather):
    login_limiter.reset()
    invite_limiter.reset()
    settings = Settings(data_dir=tmp_path / "data", public_url="http://testserver", weather_provider="open-meteo",
                        _env_file=None)
    application = create_app(settings, weather_provider=weather)
    Base.metadata.create_all(application.state.db.write_engine)
    yield application
    application.state.db.dispose()


class Api:
    """TestClient wrapper that sends the CSRF header like the real frontend."""

    def __init__(self, client: TestClient):
        self.c = client

    def _h(self, headers=None):
        h = dict(headers or {})
        token = self.c.cookies.get("tp_csrf")
        if token:
            h["X-CSRF-Token"] = token
        return h

    def get(self, url, **kw):
        return self.c.get(url, **kw)

    def post(self, url, json=None, headers=None, **kw):
        return self.c.post(url, json=json, headers=self._h(headers), **kw)

    def patch(self, url, json=None, headers=None, **kw):
        return self.c.patch(url, json=json, headers=self._h(headers), **kw)

    def put(self, url, json=None, headers=None, **kw):
        return self.c.put(url, json=json, headers=self._h(headers), **kw)

    def delete(self, url, headers=None, json=None, **kw):
        if json is not None:
            return self.c.request("DELETE", url, json=json, headers=self._h(headers), **kw)
        return self.c.delete(url, headers=self._h(headers), **kw)


def make_user(app, username, password="password123", display=None):
    with app.state.db.WriteSession() as s:
        u = User(username=username, display_name=display or username.capitalize(), password_hash=hash_password(password))
        s.add(u)
        s.commit()
        return u.id


def login(app, username, password="password123") -> Api:
    client = TestClient(app)
    client.__enter__()
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return Api(client)


@pytest.fixture
def owner(app):
    make_user(app, "alice")
    api = login(app, "alice")
    yield api
    api.c.__exit__(None, None, None)


@pytest.fixture
def boston(owner):
    r = owner.post("/api/trips/import", json=json.loads(SEED.read_text()))
    assert r.status_code == 201, r.text
    trip_id = r.json()["id"]
    return trip_id


def snapshot(api: Api, trip_id: str) -> dict:
    r = api.get(f"/api/trips/{trip_id}")
    assert r.status_code == 200, r.text
    return r.json()


def by_title(snap: dict, title_prefix: str) -> dict:
    return next(a for a in snap["activities"] if a["title"].startswith(title_prefix))


def slot_on(snap: dict, day: str, name: str) -> dict:
    return next(s for s in snap["slots"] if s["date"] == day and s["name"] == name)


def join(app, owner: Api, trip_id: str, username: str, role="editor") -> Api:
    inv = owner.post(f"/api/trips/{trip_id}/invites", json={"role": role, "max_uses": 3}).json()
    client = TestClient(app)
    client.__enter__()
    r = client.post("/api/invites/redeem", json={"token": inv["token"], "account": {
        "username": username, "display_name": username.capitalize(), "password": "password123"}})
    assert r.status_code == 200, r.text
    return Api(client)
