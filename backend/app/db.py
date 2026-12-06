from __future__ import annotations

from collections.abc import Generator
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, event, text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings, normalize_database_url

_engines: dict[str, Engine] = {}


def _ensure_sqlite_dir(database_url: str) -> None:
    if database_url.startswith("sqlite:///") and not database_url.startswith("sqlite:///:memory:"):
        db_file = Path(database_url.removeprefix("sqlite:///"))
        db_file.parent.mkdir(parents=True, exist_ok=True)


def get_engine(database_url: str | None = None) -> Engine:
    settings = get_settings()
    url = (
        normalize_database_url(database_url)
        if database_url is not None
        else settings.resolved_database_url
    )
    if url not in _engines:
        _ensure_sqlite_dir(url)
        kwargs: dict[str, Any] = {
            "echo": False,
            "pool_pre_ping": settings.DB_POOL_PRE_PING,
            "pool_recycle": settings.DB_POOL_RECYCLE,
        }
        if url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
            if ":memory:" in url:
                kwargs["poolclass"] = StaticPool
        else:
            kwargs["pool_size"] = settings.DB_POOL_SIZE
            kwargs["max_overflow"] = settings.DB_MAX_OVERFLOW

        engine = create_engine(url, **kwargs)
        if url.startswith("sqlite"):

            @event.listens_for(engine, "connect")
            def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
                cursor = dbapi_connection.cursor()
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.execute("PRAGMA journal_mode=WAL")
                cursor.close()

        _engines[url] = engine
    return _engines[url]


def init_db(database_url: str | None = None) -> None:
    # Ensure all SQLModel models are imported before create_all
    import app.models  # noqa: F401

    engine = get_engine(database_url)
    SQLModel.metadata.create_all(engine)


def get_session() -> Generator[Session]:
    engine = get_engine()
    with Session(engine) as session:
        yield session


def check_db_ready(database_url: str | None = None) -> bool:
    try:
        engine = get_engine(database_url)
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


def dispose_engines() -> None:
    for engine in _engines.values():
        engine.dispose()
    _engines.clear()
