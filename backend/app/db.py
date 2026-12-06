from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

from sqlalchemy import Engine, event
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings

_engines: dict[str, Engine] = {}


def _ensure_sqlite_dir(database_url: str) -> None:
    if database_url.startswith("sqlite:///") and not database_url.startswith("sqlite:///:memory:"):
        db_file = Path(database_url.removeprefix("sqlite:///"))
        db_file.parent.mkdir(parents=True, exist_ok=True)


def get_engine(database_url: str | None = None) -> Engine:
    url = database_url or get_settings().resolved_database_url
    if url not in _engines:
        _ensure_sqlite_dir(url)
        connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
        engine = create_engine(url, echo=False, connect_args=connect_args)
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
