from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
APP_DATA_DIR = Path(__file__).resolve().parent / "data"
DEFAULT_DB_PATH = BACKEND_DIR / "data" / "results.db"
DEV_DEFAULT_ADMIN_TOKEN = "dev-admin-token"
DEV_PLACEHOLDER_ADMIN_TOKENS = frozenset({DEV_DEFAULT_ADMIN_TOKEN, "dev-admin-token-change-me"})


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    DATABASE_URL: str = f"sqlite:///{DEFAULT_DB_PATH}"
    ADMIN_TOKEN: str = DEV_DEFAULT_ADMIN_TOKEN
    CORS_ORIGINS: str = "http://localhost:3000"
    INGEST_ENABLED: bool = False
    INGEST_INTERVAL_SECONDS: int = 30

    LLM_API_KEY: str | None = None
    LLM_BASE_URL: str | None = None
    LLM_MODEL: str | None = None

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def resolved_database_url(self) -> str:
        url = self.DATABASE_URL
        if url.startswith("sqlite:///./"):
            rel_path = url.removeprefix("sqlite:///./")
            return f"sqlite:///{(BACKEND_DIR / rel_path).resolve()}"
        return url

    @property
    def is_production(self) -> bool:
        return self.APP_ENV.strip().lower() == "production"

    @property
    def is_default_admin_token(self) -> bool:
        cleaned = self.ADMIN_TOKEN.strip()
        return not cleaned or cleaned in DEV_PLACEHOLDER_ADMIN_TOKENS

    @property
    def admin_disabled_in_production(self) -> bool:
        return self.is_production and self.is_default_admin_token


@lru_cache
def get_settings() -> Settings:
    return Settings()
