from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
APP_DATA_DIR = Path(__file__).resolve().parent / "data"
DEFAULT_DB_PATH = BACKEND_DIR / "data" / "results.db"
DEV_DEFAULT_SECRET_KEY = "dev-insecure-secret-key-change-in-production"
DEV_PLACEHOLDER_SECRET_KEYS = frozenset(
    {
        DEV_DEFAULT_SECRET_KEY,
        "change-me",
        "secret",
        "dev-secret-key",
        "dev-admin-token",
        "dev-admin-token-change-me",
    }
)


def normalize_database_url(url: str) -> str:
    """Resolve relative SQLite paths and normalize postgresql:// to psycopg 3 driver."""
    cleaned = url.strip()
    if cleaned.startswith("sqlite:///./"):
        rel_path = cleaned.removeprefix("sqlite:///./")
        return f"sqlite:///{(BACKEND_DIR / rel_path).resolve()}"
    if cleaned.startswith("postgres://"):
        return "postgresql+psycopg://" + cleaned.removeprefix("postgres://")
    if cleaned.startswith("postgresql://"):
        return "postgresql+psycopg://" + cleaned.removeprefix("postgresql://")
    return cleaned


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    LOG_LEVEL: str = "INFO"

    # Database & SQLAlchemy connection pooling
    DATABASE_URL: str = f"sqlite:///{DEFAULT_DB_PATH}"
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_PRE_PING: bool = True
    DB_POOL_RECYCLE: int = 1800

    # Optional Redis (caching, rate limiting, SSE pub/sub)
    REDIS_URL: str | None = None

    # Authentication & JWT
    SECRET_KEY: str = DEV_DEFAULT_SECRET_KEY
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 30
    DEV_ADMIN_USERNAME: str = "admin"
    DEV_ADMIN_PASSWORD: str = "dev-password-change-me"
    LOGIN_MAX_FAILED_ATTEMPTS: int = 5
    LOGIN_LOCKOUT_SECONDS: int = 300

    # Security, CORS & Rate limiting
    CORS_ORIGINS: str = "http://localhost:3000"
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_PUBLIC_PER_MINUTE: int = 120
    RATE_LIMIT_LOGIN_PER_MINUTE: int = 10
    MAX_REQUEST_BODY_BYTES: int = 1_048_576

    # Caching
    CACHE_TTL_SECONDS: int = 8
    CACHE_STALE_TTL_SECONDS: int = 30

    # Ingestion & Circuit Breaker
    INGEST_ENABLED: bool = False
    INGEST_INTERVAL_SECONDS: int = 30
    INGEST_SOURCE_TIMEOUT_SECONDS: float = 10.0
    INGEST_MAX_RETRIES: int = 3
    INGEST_BACKOFF_BASE_SECONDS: float = 0.5
    INGEST_BACKOFF_MAX_SECONDS: float = 10.0
    CIRCUIT_FAILURE_THRESHOLD: int = 3
    CIRCUIT_RECOVERY_TIMEOUT_SECONDS: float = 60.0

    # Auto-publish & conflict resolution
    AUTO_PUBLISH: bool = True
    CONFLICT_RULE: str = "official,confidence,recent"

    # Privacy-friendly first-party analytics
    ANALYTICS_RESPECT_DNT: bool = True
    ANALYTICS_RAW_RETENTION_DAYS: int = 30
    TRUSTED_PROXY_HOPS: int = 2
    ANALYTICS_INTERNAL_HOSTS: str = "results-web-um9l.onrender.com"

    # Situation room: field agents
    AGENT_TOKEN_HOURS: int = 168
    AGENT_MAX_FAILED_PINS: int = 5
    AGENT_LOCKOUT_BASE_SECONDS: int = 900
    AGENT_LOCKOUT_MAX_SECONDS: int = 14400
    RATE_LIMIT_AGENT_LOGIN_PER_MINUTE: int = 300
    RATE_LIMIT_AGENT_PER_MINUTE: int = 60

    # Situation room: evidence storage (local disk in dev; S3 in production, P5)
    # "local" (files under EVIDENCE_DIR) or "vercel-blob" (private Vercel Blob store).
    EVIDENCE_STORE: Literal["local", "vercel-blob"] = "local"
    EVIDENCE_DIR: str = str(BACKEND_DIR / "data" / "evidence")
    EVIDENCE_MAX_BYTES: int = 15_728_640

    # Situation room checks
    TURNOUT_FLAG_THRESHOLD: float = 0.9
    CHECKIN_FAR_METRES: float = 1000.0
    # Situation room: a PU is "silent" with no check-in by this WAT time, or no result this
    # long after its close report.
    SILENCE_CHECKIN_BY: str = "09:00"
    SILENCE_RESULT_AFTER_CLOSE_MINUTES: int = 120
    # The 18-of-27 tracker marks an LGA provisional below this share of its PUs reported.
    LGA_PROVISIONAL_BELOW: float = 0.5
    OUR_PARTY: str = "PDP"
    # Room screens are limited per signed-in staff user (an office shares one IP).
    RATE_LIMIT_ROOM_PER_MINUTE: int = 600
    # The candidate's big screen stays signed in for the day.
    PRINCIPAL_JWT_EXPIRE_HOURS: int = 16

    # Optional LLM extractor
    LLM_API_KEY: str | None = None
    LLM_BASE_URL: str | None = None
    LLM_MODEL: str | None = None

    @property
    def cors_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def resolved_database_url(self) -> str:
        return normalize_database_url(self.DATABASE_URL)

    @property
    def resolved_redis_url(self) -> str | None:
        if self.REDIS_URL is None:
            return None
        cleaned = self.REDIS_URL.strip()
        return cleaned or None

    @property
    def is_production(self) -> bool:
        return self.APP_ENV.strip().lower() == "production"

    @property
    def is_development(self) -> bool:
        return self.APP_ENV.strip().lower() == "development"

    @property
    def is_weak_secret_key(self) -> bool:
        cleaned = self.SECRET_KEY.strip()
        if not cleaned or cleaned in DEV_PLACEHOLDER_SECRET_KEYS:
            return True
        if len(cleaned) < 32:
            return True
        if len(set(cleaned)) < 8:
            return True
        return False


@lru_cache
def get_settings() -> Settings:
    return Settings()
