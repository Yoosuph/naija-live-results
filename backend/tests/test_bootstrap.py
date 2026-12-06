import json

from app import bootstrap
from app.auth import verify_password
from app.config import APP_DATA_DIR
from app.db import get_engine
from app.models import AdminUser, PollingUnit, Ward
from app.seed import DEFAULT_PUS_DIR
from sqlmodel import Session, col, select


def test_bootstrap_admin_skipped_without_env(monkeypatch):
    monkeypatch.delenv("ADMIN_BOOTSTRAP_USERNAME", raising=False)
    monkeypatch.delenv("ADMIN_BOOTSTRAP_PASSWORD", raising=False)
    assert bootstrap.ensure_bootstrap_admin() is False


def test_bootstrap_admin_created_and_rotated(monkeypatch):
    monkeypatch.setenv("ADMIN_BOOTSTRAP_USERNAME", "boot-admin")
    monkeypatch.setenv("ADMIN_BOOTSTRAP_PASSWORD", "first-password-123")
    assert bootstrap.ensure_bootstrap_admin() is True
    monkeypatch.setenv("ADMIN_BOOTSTRAP_PASSWORD", "second-password-456")
    assert bootstrap.ensure_bootstrap_admin() is True
    with Session(get_engine()) as s:
        user = s.exec(select(AdminUser).where(AdminUser.username == "boot-admin")).one()
        assert user.role == "admin"
        assert verify_password("second-password-456", user.password_hash)


def test_ensure_demo_seed_reseeds_legacy_demo_wards_and_matches_inec_registry(
    db_session: Session,
    monkeypatch,
) -> None:
    monkeypatch.setenv("SEED_PROFILE", "lite")
    # Fixture DB starts with legacy demo-ward-01 slugs
    legacy = db_session.exec(
        select(Ward).where(col(Ward.slug).startswith("demo-ward-"))
    ).first()
    assert legacy is not None

    stats = bootstrap.ensure_demo_seed()
    assert stats.get("skipped") is None
    assert stats["wards"] == 8809
    assert stats["polling_units"] > 8809

    # Subsequent run skips because real wards are now present
    second = bootstrap.ensure_demo_seed()
    assert second == {"skipped": 1}

    inec_wards = json.loads((APP_DATA_DIR / "inec-wards.json").read_text(encoding="utf-8"))
    bebeji_pu_json = json.loads(
        (DEFAULT_PUS_DIR / "kano" / "bebeji.json").read_text(encoding="utf-8")
    )
    bebeji_pu_codes = {row[0]: row[1] for row in bebeji_pu_json["rows"]}

    with Session(get_engine()) as s:
        assert (
            s.exec(select(Ward).where(col(Ward.slug).startswith("demo-ward-"))).first()
            is None
        )
        bebeji_wards = list(
            s.exec(
                select(Ward)
                .where(Ward.state_slug == "kano", Ward.lga_slug == "bebeji")
                .order_by(Ward.inec_code)
            ).all()
        )
        expected_bebeji = sorted(inec_wards["kano"]["bebeji"], key=lambda w: w["code"])
        assert [(w.inec_code, w.slug, w.name) for w in bebeji_wards] == [
            (w["code"], w["slug"], w["name"]) for w in expected_bebeji
        ]

        bebeji_pus = list(
            s.exec(
                select(PollingUnit).where(
                    PollingUnit.state_slug == "kano", PollingUnit.lga_slug == "bebeji"
                )
            ).all()
        )
        assert len(bebeji_pus) >= len(bebeji_wards)
        for pu in bebeji_pus:
            assert pu.code in bebeji_pu_codes
            assert pu.inec_code == pu.code
            assert pu.name == bebeji_pu_codes[pu.code]


def test_ensure_demo_seed_reseeds_when_only_some_polling_units_exist(
    db_session: Session,
    monkeypatch,
) -> None:
    """Older deploys seeded a few units per ward; bootstrap must top up to the full directory."""
    monkeypatch.setenv("SEED_PROFILE", "lite")
    bootstrap.ensure_demo_seed()
    with Session(get_engine()) as s:
        first = s.exec(select(PollingUnit).limit(1)).one()
        from sqlalchemy import delete

        s.exec(delete(PollingUnit).where(PollingUnit.id != first.id))  # type: ignore[call-overload]
        s.commit()
    bootstrap.ensure_demo_seed()
    with Session(get_engine()) as s:
        from sqlalchemy import func

        count = s.exec(select(func.count()).select_from(PollingUnit)).one()
    assert count >= bootstrap.MIN_FULL_PU_COUNT
