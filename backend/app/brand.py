from __future__ import annotations

import json
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent


class BrandConfigError(ValueError):
    """Raised when brand.config.json is missing or fails brand.schema.json validation."""


def _default_config_path() -> Path:
    env_path = os.environ.get("BRAND_CONFIG_PATH")
    if env_path:
        return Path(env_path)
    for candidate in (REPO_ROOT / "brand.config.json", BACKEND_DIR / "brand.config.json"):
        if candidate.is_file():
            return candidate
    return REPO_ROOT / "brand.config.json"


def _default_schema_path() -> Path:
    env_path = os.environ.get("BRAND_SCHEMA_PATH")
    if env_path:
        return Path(env_path)
    for candidate in (REPO_ROOT / "brand.schema.json", BACKEND_DIR / "brand.schema.json"):
        if candidate.is_file():
            return candidate
    return REPO_ROOT / "brand.schema.json"


def _validate_against_schema(data: Any, schema: dict[str, Any], path: str = "$") -> None:
    expected_type = schema.get("type")
    if expected_type == "object":
        if not isinstance(data, dict):
            raise BrandConfigError(f"{path}: expected object, got {type(data).__name__}")
        for req_key in schema.get("required", []):
            if req_key not in data:
                raise BrandConfigError(f"{path}.{req_key}: missing required property")
        props: dict[str, Any] = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            unknown = set(data.keys()) - set(props.keys())
            if unknown:
                raise BrandConfigError(
                    f"{path}: unexpected properties: {', '.join(sorted(unknown))}"
                )
        for key, value in data.items():
            if key in props:
                _validate_against_schema(value, props[key], f"{path}.{key}")
    elif expected_type == "string":
        if not isinstance(data, str):
            raise BrandConfigError(f"{path}: expected string, got {type(data).__name__}")
        min_length = schema.get("minLength")
        if isinstance(min_length, int) and len(data) < min_length:
            raise BrandConfigError(
                f"{path}: string length {len(data)} is shorter than minLength {min_length}"
            )
        pattern = schema.get("pattern")
        if isinstance(pattern, str) and re.search(pattern, data) is None:
            raise BrandConfigError(f"{path}: value {data!r} does not match pattern {pattern!r}")
    elif expected_type == "boolean":
        if not isinstance(data, bool):
            raise BrandConfigError(f"{path}: expected boolean, got {type(data).__name__}")


def _expand_tokens(
    template: str,
    *,
    product_name: str,
    short_name: str,
    tagline: str,
    domain: str,
) -> str:
    return (
        template.replace("{productName}", product_name)
        .replace("{shortName}", short_name)
        .replace("{tagline}", tagline)
        .replace("{domain}", domain)
    )


def _slugify(value: str, sep: str = "-") -> str:
    tokens = re.findall(r"[a-z0-9]+", value.lower())
    return sep.join(tokens) if tokens else "app"


def _pascal_case(value: str) -> str:
    tokens = re.findall(r"[A-Za-z0-9]+", value)
    return "".join(tok[:1].upper() + tok[1:] for tok in tokens) or "App"


class BrandAssets(BaseModel):
    model_config = ConfigDict(frozen=True)

    logo: str
    wordmark: str
    favicon: str
    og_image: str = Field(alias="ogImage")
    credits_logo: str = Field(default="/brand/logo.webp", alias="creditsLogo")


class BrandSocial(BaseModel):
    model_config = ConfigDict(frozen=True)

    title_template: str = Field(alias="titleTemplate")
    default_title: str = Field(alias="defaultTitle")
    description: str
    twitter_handle: str = Field(default="", alias="twitterHandle")


class BrandCredits(BaseModel):
    model_config = ConfigDict(frozen=True)

    text: str
    url: str


class BrandConfig(BaseModel):
    model_config = ConfigDict(frozen=True, populate_by_name=True)

    product_name: str = Field(alias="productName")
    short_name: str = Field(alias="shortName")
    tagline: str
    domain: str
    domain_note: str = Field(default="", alias="domainNote")
    contact_email: str = Field(alias="contactEmail")
    accent_colour: str = Field(alias="accentColour")
    assets: BrandAssets
    social: BrandSocial
    credits: BrandCredits
    copyright_owner: str = Field(alias="copyrightOwner")

    @property
    def slug(self) -> str:
        return _slugify(self.product_name, "-")

    @property
    def snake_slug(self) -> str:
        return _slugify(self.product_name, "_")

    @property
    def compact_slug(self) -> str:
        return _slugify(self.product_name, "")

    @property
    def logger_name(self) -> str:
        return self.snake_slug

    @property
    def bot_name(self) -> str:
        return f"{_pascal_case(self.product_name)}Bot"

    @property
    def user_agent(self) -> str:
        return (
            f"{self.bot_name}/0.1 (+https://{self.domain}; "
            f"{self.credits.url}; election-results-aggregator)"
        )

    @property
    def resolved_title_template(self) -> str:
        return _expand_tokens(
            self.social.title_template,
            product_name=self.product_name,
            short_name=self.short_name,
            tagline=self.tagline,
            domain=self.domain,
        )

    @property
    def resolved_default_title(self) -> str:
        return _expand_tokens(
            self.social.default_title,
            product_name=self.product_name,
            short_name=self.short_name,
            tagline=self.tagline,
            domain=self.domain,
        )

    def format_title(self, page_title: str | None = None) -> str:
        if not page_title or not page_title.strip():
            return self.resolved_default_title
        return self.resolved_title_template.replace("%s", page_title.strip())

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "product_name": self.product_name,
            "short_name": self.short_name,
            "tagline": self.tagline,
            "domain": self.domain,
            "contact_email": self.contact_email,
            "accent_colour": self.accent_colour,
            "credits": {"text": self.credits.text, "url": self.credits.url},
            "copyright_owner": self.copyright_owner,
        }


def load_brand_config(
    config_path: Path | None = None,
    schema_path: Path | None = None,
) -> BrandConfig:
    cfg_file = config_path or _default_config_path()
    sch_file = schema_path or _default_schema_path()

    if not cfg_file.is_file():
        raise BrandConfigError(f"Brand config file not found: {cfg_file}")
    if not sch_file.is_file():
        raise BrandConfigError(f"Brand schema file not found: {sch_file}")

    try:
        raw_config = json.loads(cfg_file.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise BrandConfigError(f"Invalid JSON in {cfg_file}: {exc}") from exc

    try:
        raw_schema = json.loads(sch_file.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise BrandConfigError(f"Invalid JSON in {sch_file}: {exc}") from exc

    _validate_against_schema(raw_config, raw_schema)

    try:
        return BrandConfig.model_validate(raw_config)
    except Exception as exc:
        raise BrandConfigError(f"Brand config validation failed: {exc}") from exc


@lru_cache
def get_brand() -> BrandConfig:
    return load_brand_config()
