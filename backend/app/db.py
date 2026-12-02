"""SQLite engine setup.

Two engines share one database file:
* the read engine starts ordinary (deferred) transactions, so reads run concurrently under WAL;
* the write engine starts every transaction with BEGIN IMMEDIATE, so writers queue on the
  database lock up front (bounded by busy_timeout) instead of failing mid-transaction.
"""
from collections.abc import Iterator
from datetime import datetime, timezone

from sqlalchemy import String, create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.types import TypeDecorator

BUSY_TIMEOUT_MS = 10_000


class Base(DeclarativeBase):
    pass


class UTCDateTime(TypeDecorator):
    """Timezone-aware datetime stored as a sortable UTC ISO string."""

    impl = String(32)
    cache_ok = True
    FMT = "%Y-%m-%dT%H:%M:%S.%fZ"

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            raise ValueError("naive datetimes are not allowed; attach a timezone")
        return value.astimezone(timezone.utc).strftime(self.FMT)

    def process_result_value(self, value, dialect):
        if value is None:
            return None
        return datetime.strptime(value, self.FMT).replace(tzinfo=timezone.utc)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _make_engine(url: str, immediate: bool) -> Engine:
    engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": BUSY_TIMEOUT_MS / 1000})

    @event.listens_for(engine, "connect")
    def _connect(dbapi_conn, _record):
        dbapi_conn.isolation_level = None  # let SQLAlchemy emit BEGIN itself
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        cur.execute(f"PRAGMA busy_timeout={BUSY_TIMEOUT_MS}")
        cur.execute("PRAGMA foreign_keys=ON")
        cur.execute("PRAGMA synchronous=NORMAL")
        cur.close()

    @event.listens_for(engine, "begin")
    def _begin(conn):
        conn.exec_driver_sql("BEGIN IMMEDIATE" if immediate else "BEGIN")

    return engine


class Database:
    def __init__(self, path: str):
        url = f"sqlite:///{path}"
        self.read_engine = _make_engine(url, immediate=False)
        self.write_engine = _make_engine(url, immediate=True)
        self.ReadSession = sessionmaker(self.read_engine, expire_on_commit=False)
        self.WriteSession = sessionmaker(self.write_engine, expire_on_commit=False)

    def read(self) -> Iterator[Session]:
        with self.ReadSession() as s:
            yield s

    def write(self) -> Iterator[Session]:
        with self.WriteSession() as s:
            yield s

    def dispose(self) -> None:
        self.read_engine.dispose()
        self.write_engine.dispose()
