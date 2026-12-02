"""FastAPI application factory. Run with one worker: WebSocket fan-out is in-process."""
import json
import logging
import logging.config
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from . import __version__
from .config import Settings, get_settings
from .db import Database
from .errors import install_error_handlers
from .realtime import Hub
from .routers import activities, auth, misc, planning, scratch, trips, ws
from .services.geocode import Geocoder
from .services.weather import WeatherProvider, WeatherService


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        out = {"time": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"), "level": record.levelname.lower(),
               "logger": record.name, "message": record.getMessage()}
        if record.exc_info:
            out["exception"] = self.formatException(record.exc_info)
        return json.dumps(out, ensure_ascii=False)


LOG_CONFIG = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"json": {"()": "app.main.JsonFormatter"}},
    "handlers": {"stderr": {"class": "logging.StreamHandler", "formatter": "json", "stream": "ext://sys.stderr"}},
    "loggers": {
        "planner": {"handlers": ["stderr"], "level": "INFO", "propagate": False},
        "uvicorn": {"handlers": ["stderr"], "level": "INFO", "propagate": False},
        "uvicorn.access": {"handlers": ["stderr"], "level": "INFO", "propagate": False},
    },
}


def create_app(settings: Settings | None = None, weather_provider: WeatherProvider | None = None) -> FastAPI:
    settings = settings or get_settings()
    settings.ensure_dirs()
    db = Database(str(settings.db_path))
    hub = Hub()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        hub.bind_loop()
        logging.getLogger("planner").info("planner backend started (db=%s)", settings.db_path)
        yield
        await hub.close_all()
        db.dispose()

    app = FastAPI(title="Trip Planner API", version=__version__, docs_url="/api/docs", redoc_url=None,
                  openapi_url="/api/openapi.json", lifespan=lifespan)
    app.state.settings = settings
    app.state.db = db
    app.state.hub = hub
    app.state.weather = WeatherService(settings, weather_provider)
    app.state.geocoder = Geocoder(settings)
    install_error_handlers(app)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        if request.url.path.startswith("/api/") and "cache-control" not in response.headers:
            response.headers["Cache-Control"] = "no-store"
        return response

    for r in (auth.router, trips.router, activities.router, planning.router, scratch.router, misc.router, ws.router):
        app.include_router(r)
    return app


def app_factory() -> FastAPI:
    """Entry point for `uvicorn --factory app.main:app_factory`."""
    return create_app()
