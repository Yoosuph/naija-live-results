from __future__ import annotations

from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_docker_compose_syntax_services_ports_and_healthchecks() -> None:
    compose_path = REPO_ROOT / "docker-compose.yml"
    assert compose_path.is_file()

    compose = yaml.safe_load(compose_path.read_text(encoding="utf-8"))
    assert isinstance(compose, dict)

    services = compose.get("services")
    assert isinstance(services, dict)
    expected_services = {"postgres", "redis", "api", "worker", "web"}
    assert set(services.keys()) == expected_services

    assert services["postgres"]["image"] == "postgres:17"
    assert "5432:5432" in services["postgres"]["ports"]
    assert "healthcheck" in services["postgres"]

    assert services["redis"]["image"] == "redis:7"
    assert "6379:6379" in services["redis"]["ports"]
    assert "healthcheck" in services["redis"]

    assert services["api"]["build"]["dockerfile"] == "backend/Dockerfile"
    assert "8000:8000" in services["api"]["ports"]
    assert "healthcheck" in services["api"]
    assert "postgres" in services["api"]["depends_on"]
    assert "redis" in services["api"]["depends_on"]

    assert services["worker"]["build"]["dockerfile"] == "backend/Dockerfile"
    assert services["worker"]["command"] == ["python", "-m", "app.worker"]
    assert "healthcheck" in services["worker"]

    assert services["web"]["build"]["dockerfile"] == "frontend/Dockerfile"
    assert "3000:3000" in services["web"]["ports"]
    assert "healthcheck" in services["web"]

    for name in expected_services:
        hc = services[name]["healthcheck"]
        assert "test" in hc and hc["test"]


def test_dockerfiles_and_dockerignore_invariants() -> None:
    backend_df = (REPO_ROOT / "backend" / "Dockerfile").read_text(encoding="utf-8")
    frontend_df = (REPO_ROOT / "frontend" / "Dockerfile").read_text(encoding="utf-8")

    # Multi-stage, pinned images, non-root users, healthchecks, bootstrap/standalone
    assert backend_df.count("FROM python:3.13-slim") == 2
    assert "USER app" in backend_df
    assert "/healthz" in backend_df
    assert "scripts/render-start.sh" in backend_df

    assert frontend_df.count("FROM node:22-alpine") == 3
    assert "USER nextjs" in frontend_df
    assert "NEXT_OUTPUT_STANDALONE=1" in frontend_df
    assert "server.js" in frontend_df
    assert "HEALTHCHECK" in frontend_df

    assert (REPO_ROOT / ".dockerignore").is_file()
    assert (REPO_ROOT / "backend" / ".dockerignore").is_file()
    assert (REPO_ROOT / "frontend" / ".dockerignore").is_file()
    assert (REPO_ROOT / ".env.example").is_file()
