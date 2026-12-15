"""Vercel deployment config: dependencies, entrypoint, bundle and the build step."""

from __future__ import annotations

import json
import tomllib
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent


def _requirements() -> list[str]:
    lines = (BACKEND / "requirements.txt").read_text().splitlines()
    return [line.strip() for line in lines if line.strip() and not line.startswith("#")]


def _pyproject() -> dict:
    return tomllib.loads((BACKEND / "pyproject.toml").read_text())


def test_pyproject_dependencies_match_requirements_txt() -> None:
    # Vercel may install from either file; they must never disagree.
    assert _pyproject()["project"]["dependencies"] == _requirements()
    assert any(req.startswith("vercel-blob>=0.5") for req in _requirements())


def test_vercel_entrypoint_python_version_and_build_step() -> None:
    project = _pyproject()
    assert project["tool"]["vercel"]["entrypoint"] == "app.main:app"
    assert project["tool"]["vercel"]["scripts"]["build"] == "python scripts/vercel_build.py"
    assert project["project"]["requires-python"] == ">=3.13"


def test_vercel_json_excludes_tests_and_local_data() -> None:
    config = json.loads((BACKEND / "vercel.json").read_text())
    function = config["functions"]["app/main.py"]
    assert function["maxDuration"] == 60
    for pattern in ("tests/**", "data/**", ".venv/**"):
        assert pattern in function["excludeFiles"]


@pytest.mark.parametrize(
    ("env", "expected"),
    [
        ({"VERCEL_ENV": "production", "DATABASE_URL": "postgresql://x"}, "migrate"),
        ({"VERCEL_ENV": "preview", "DATABASE_URL": "postgresql://x"}, "skip"),
        (
            {"VERCEL_ENV": "production", "DATABASE_URL": "postgresql://x", "MIGRATE_ON_BUILD": "0"},
            "skip",
        ),
        ({"VERCEL_ENV": "production"}, "error"),
        ({"VERCEL_ENV": "production", "DATABASE_URL": "sqlite:///./data/x.db"}, "error"),
        ({}, "skip"),
    ],
)
def test_build_step_only_migrates_production_postgres(env: dict[str, str], expected: str) -> None:
    from scripts.vercel_build import decide

    assert decide(env) == expected


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"DATABASE_URL": "sqlite:///./data/results.db"}, "DATABASE_URL"),
        ({"EVIDENCE_STORE": "local"}, "EVIDENCE_STORE"),
    ],
)
def test_on_vercel_startup_refuses_local_disk(overrides: dict[str, str], message: str) -> None:
    from app.auth import validate_startup_security
    from app.config import Settings

    base = {
        "DATABASE_URL": "postgresql://u:p@host/db",
        "EVIDENCE_STORE": "vercel-blob",
        "SECRET_KEY": "x" * 40,
    }
    with pytest.raises(RuntimeError, match=message):
        validate_startup_security(Settings(**{**base, **overrides}), on_vercel=True)
    validate_startup_security(Settings(**base), on_vercel=True)  # Postgres + Blob is fine


def test_build_step_migrates_over_the_direct_connection_when_neon_provides_one() -> None:
    from scripts.vercel_build import migration_env

    env = {"DATABASE_URL": "postgresql://pooled", "DATABASE_URL_UNPOOLED": "postgresql://direct"}
    assert migration_env(env)["DATABASE_URL"] == "postgresql://direct"
    assert (
        migration_env({"DATABASE_URL": "postgresql://only"})["DATABASE_URL"] == "postgresql://only"
    )


def test_api_bundle_carries_brand_files_identical_to_the_repo_root() -> None:
    """Vercel bundles the API from backend/ alone; brand.py falls back to these copies."""
    backend = Path(__file__).resolve().parents[1]
    for name in ("brand.config.json", "brand.schema.json"):
        copy = backend / name
        assert copy.is_file(), f"backend/{name} is missing; copy it from the repo root"
        assert copy.read_bytes() == (backend.parent / name).read_bytes(), (
            f"backend/{name} differs from the root copy"
        )
