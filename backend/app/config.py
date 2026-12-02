"""Application settings, read from environment variables (prefix TP_) and the repo's .env file."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TP_", env_file=REPO_ROOT / ".env", extra="ignore")

    # Durable state (SQLite, backups, logs, PID files). Must survive code updates.
    data_dir: Path = REPO_ROOT / "var"

    # FastAPI binds to localhost only; Caddy is the public entry point.
    backend_host: str = "127.0.0.1"
    backend_port: int = 8765

    # Caddy site address, e.g. ":8000" (plain HTTP on all interfaces), "192.168.1.5:8000" (LAN only),
    # or "planner.example.com" (automatic HTTPS; needs ports 80/443 and DNS).
    site_address: str = ":8000"
    # Base URL people use to reach the app; used to build invite links.
    public_url: str = "http://localhost:8000"

    # Set true whenever the app is served over HTTPS.
    cookie_secure: bool = False
    session_days: int = 30
    # Extra browser origins allowed for mutations/WebSockets (e.g. the Vite dev server).
    extra_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    weather_provider: str = "open-meteo"  # "open-meteo" or "none"
    weather_cache_minutes: int = 60
    weather_timeout_seconds: float = 8.0

    geocoder: str = "none"  # "none" or "nominatim"
    geocoder_user_agent: str = "self-hosted-travel-planner/1.0"
    geocoder_min_interval_seconds: float = 1.1

    log_level: str = "info"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "db" / "planner.sqlite3"

    @property
    def backup_dir(self) -> Path:
        return self.data_dir / "backups"

    @property
    def log_dir(self) -> Path:
        return self.data_dir / "logs"

    @property
    def run_dir(self) -> Path:
        return self.data_dir / "run"

    def ensure_dirs(self) -> None:
        for d in (self.db_path.parent, self.backup_dir, self.log_dir, self.run_dir):
            d.mkdir(parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    return Settings()
