from sqlmodel import Session, select

from app import bootstrap
from app.auth import verify_password
from app.db import get_engine
from app.models import AdminUser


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
