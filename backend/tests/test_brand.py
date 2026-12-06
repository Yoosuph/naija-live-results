from __future__ import annotations

import json
from pathlib import Path

import pytest
from app.brand import BrandConfigError, get_brand, load_brand_config
from app.ingest.fetcher import DEFAULT_USER_AGENT
from app.main import app
from app.notifications import render_editorial_alert_email
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
BRAND_CONFIG_PATH = REPO_ROOT / "brand.config.json"
BRAND_SCHEMA_PATH = REPO_ROOT / "brand.schema.json"


def test_brand_loader_validates_and_matches_root_config() -> None:
    raw = json.loads(BRAND_CONFIG_PATH.read_text(encoding="utf-8"))
    loaded = load_brand_config(BRAND_CONFIG_PATH, BRAND_SCHEMA_PATH)

    assert loaded.product_name == raw["productName"]
    assert loaded.short_name == raw["shortName"]
    assert loaded.tagline == raw["tagline"]
    assert loaded.domain == raw["domain"]
    assert loaded.contact_email == raw["contactEmail"]
    assert loaded.accent_colour == raw["accentColour"]
    assert loaded.credits.text == raw["credits"]["text"]
    assert loaded.credits.url == raw["credits"]["url"]
    assert loaded.copyright_owner == raw["copyrightOwner"]
    assert loaded.product_name in loaded.resolved_title_template
    assert "%s" in loaded.resolved_title_template
    assert loaded.format_title("Kano") == loaded.resolved_title_template.replace("%s", "Kano")


def test_brand_loader_rejects_invalid_schema_values(tmp_path: Path) -> None:
    base = json.loads(BRAND_CONFIG_PATH.read_text(encoding="utf-8"))

    # Invalid accentColour
    bad_colour = {**base, "accentColour": "red"}
    bad_colour_path = tmp_path / "bad_colour.json"
    bad_colour_path.write_text(json.dumps(bad_colour), encoding="utf-8")
    with pytest.raises(BrandConfigError, match="accentColour"):
        load_brand_config(bad_colour_path, BRAND_SCHEMA_PATH)

    # Missing required field
    missing = {k: v for k, v in base.items() if k != "productName"}
    missing_path = tmp_path / "missing.json"
    missing_path.write_text(json.dumps(missing), encoding="utf-8")
    with pytest.raises(BrandConfigError, match="productName"):
        load_brand_config(missing_path, BRAND_SCHEMA_PATH)

    # Unknown additional property
    extra = {**base, "unexpectedField": "nope"}
    extra_path = tmp_path / "extra.json"
    extra_path.write_text(json.dumps(extra), encoding="utf-8")
    with pytest.raises(BrandConfigError, match="unexpected properties"):
        load_brand_config(extra_path, BRAND_SCHEMA_PATH)


def test_brand_derived_identifiers_and_notifications(tmp_path: Path) -> None:
    raw = json.loads(BRAND_CONFIG_PATH.read_text(encoding="utf-8"))
    custom = {
        **raw,
        "productName": "Civic Tally",
        "shortName": "Civic Tally",
        "domain": "civictally.example",
        "contactEmail": "desk@civictally.example",
    }
    custom_path = tmp_path / "custom.json"
    custom_path.write_text(json.dumps(custom), encoding="utf-8")
    brand = load_brand_config(custom_path, BRAND_SCHEMA_PATH)

    assert brand.slug == "civic-tally"
    assert brand.logger_name == "civic_tally"
    assert brand.bot_name == "CivicTallyBot"
    assert "CivicTallyBot/" in brand.user_agent
    assert "civictally.example" in brand.user_agent

    notif = render_editorial_alert_email(
        subject_line="Conflict flagged in Ikeja",
        heading="Conflict alert",
        summary_lines=["Ward 01 PU 002 shows 240 vs 300 votes."],
        brand=brand,
    )
    assert notif.subject == "[Civic Tally] Conflict flagged in Ikeja"
    assert notif.from_address == "desk@civictally.example"
    assert "Civic Tally" in notif.text_body
    assert "https://civictally.example/admin/review" in notif.html_body
    assert raw["credits"]["text"] in notif.text_body


def test_fastapi_openapi_fetcher_ua_and_brand_endpoint(client: TestClient) -> None:
    brand = get_brand()
    assert app.title == f"{brand.product_name} API"
    assert brand.tagline in (app.description or "")
    assert DEFAULT_USER_AGENT == brand.user_agent
    assert brand.bot_name in DEFAULT_USER_AGENT

    r = client.get("/api/brand")
    assert r.status_code == 200
    payload = r.json()
    assert payload["product_name"] == brand.product_name
    assert payload["credits"]["text"] == brand.credits.text
    assert payload["credits"]["url"] == brand.credits.url
