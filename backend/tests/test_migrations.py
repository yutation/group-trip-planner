"""Migrations build the same schema as the models, on a fresh database."""
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.db import Base

from .conftest import REPO


def test_migrations_match_models(tmp_path):
    url = f"sqlite:///{tmp_path / 'm.sqlite3'}"
    cfg = Config(str(REPO / "backend" / "alembic.ini"))
    cfg.attributes["db_url"] = url
    cfg.attributes["configure_logging"] = False
    command.upgrade(cfg, "head")
    command.check(cfg)  # raises if models and migrations differ
    tables = set(inspect(create_engine(url)).get_table_names())
    assert set(Base.metadata.tables) <= tables
