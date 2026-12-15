from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from app.config import get_settings
from app.main import app
from app.models import Evidence, Report
from app.situation import evidence as evidence_module
from app.situation.evidence import LocalEvidenceStore, get_evidence_store
from fastapi.testclient import TestClient
from sqlalchemy import func
from sqlmodel import Session, select

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 2000
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 2000


@pytest.fixture()
def store(tmp_path: Path, client: TestClient) -> LocalEvidenceStore:
    local = LocalEvidenceStore(tmp_path / "evidence")
    app.dependency_overrides[get_evidence_store] = lambda: local
    return local


def _day(client: TestClient, admin: dict[str, str], slug: str, status: str) -> None:
    client.post(
        "/api/admin/election-days",
        json={"slug": slug, "name": slug, "date": "2027-03-06"},
        headers=admin,
    )
    client.patch(f"/api/admin/election-days/{slug}", json={"status": status}, headers=admin)


def _report(client: TestClient, headers: dict[str, str]) -> str:
    report_uuid = str(uuid.uuid4())
    res = client.post(
        "/api/agent/reports",
        json={
            "uuid": report_uuid,
            "type": "incident",
            "device_time": datetime.now(UTC).isoformat(),
            "payload": {
                "category": "vote_buying",
                "severity": "high",
                "description": "Cash at the queue",
                "ongoing": False,
            },
        },
        headers=headers,
    )
    assert res.status_code == 201, res.text
    return report_uuid


def _put(
    client: TestClient,
    headers: dict[str, str],
    report_uuid: str,
    body: bytes = JPEG,
    content_type: str = "image/jpeg",
    evidence_uuid: str | None = None,
    variant: str = "original",
):
    return client.put(
        f"/api/agent/evidence/{evidence_uuid or uuid.uuid4()}",
        params={"report_uuid": report_uuid, "kind": "photo", "variant": variant},
        content=body,
        headers={
            **headers,
            "Content-Type": content_type,
            "X-Capture-Time": "2027-03-06T09:15:00+01:00",
        },
    )


@pytest.fixture()
def live(jigawa_session: Session, client: TestClient, admin_headers: dict[str, str]) -> None:
    _day(client, admin_headers, "gov-2027", "live")


def test_upload_photo_hash_matches(
    jigawa_session: Session, live, store: LocalEvidenceStore, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    report_uuid = _report(client, headers)
    evidence_uuid = str(uuid.uuid4())
    res = _put(client, headers, report_uuid, evidence_uuid=evidence_uuid)
    assert res.status_code == 201, res.text
    assert res.json()["sha256"] == hashlib.sha256(JPEG).hexdigest()
    assert res.json()["size_bytes"] == len(JPEG)

    key = f"gov-2027/17-06-01-003/{report_uuid}/{evidence_uuid}-original.jpg"
    assert (store.root / key).read_bytes() == JPEG
    row = jigawa_session.exec(select(Evidence)).one()
    assert row.storage_key == key
    assert row.capture_time is not None

    listed = client.get("/api/agent/reports", headers=headers).json()
    assert listed[0]["evidence_count"] == 1


def test_reupload_same_evidence_is_idempotent(
    jigawa_session: Session, live, store, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    report_uuid = _report(client, headers)
    evidence_uuid = str(uuid.uuid4())
    assert _put(client, headers, report_uuid, evidence_uuid=evidence_uuid).status_code == 201
    again = _put(client, headers, report_uuid, evidence_uuid=evidence_uuid)
    assert again.status_code == 200
    assert again.json()["created"] is False
    assert jigawa_session.exec(select(func.count()).select_from(Evidence)).one() == 1


def test_same_uuid_different_bytes_409(
    jigawa_session: Session, live, store, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    report_uuid = _report(client, headers)
    evidence_uuid = str(uuid.uuid4())
    _put(client, headers, report_uuid, evidence_uuid=evidence_uuid)
    other = _put(client, headers, report_uuid, body=JPEG + b"x", evidence_uuid=evidence_uuid)
    assert other.status_code == 409


def test_mislabelled_type_415(
    jigawa_session: Session, live, store, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    report_uuid = _report(client, headers)
    assert _put(client, headers, report_uuid, body=PNG).status_code == 415
    assert _put(client, headers, report_uuid, body=b"hello world" * 10).status_code == 415
    assert _put(client, headers, report_uuid, content_type="text/plain").status_code == 415
    assert _put(client, headers, report_uuid, body=PNG, content_type="image/png").status_code == 201


def test_unknown_report_404(
    jigawa_session: Session, live, store, make_agent, client: TestClient
) -> None:
    _, _, headers = make_agent()
    assert _put(client, headers, str(uuid.uuid4())).status_code == 404


def test_other_agents_report_403(
    jigawa_session: Session, live, store, make_agent, client: TestClient
) -> None:
    _, _, one = make_agent()
    _, _, two = make_agent(phone="+2348030000002", code="17/06/01/001")
    report_uuid = _report(client, one)
    assert _put(client, two, report_uuid).status_code == 403


def test_body_over_limit_413(
    jigawa_session: Session,
    live,
    store,
    make_agent,
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, _, headers = make_agent()
    report_uuid = _report(client, headers)
    big = b"\xff\xd8\xff\xe0" + b"0" * (3 * 1024 * 1024)
    assert _put(client, headers, report_uuid, body=big).status_code == 201

    monkeypatch.setenv("EVIDENCE_MAX_BYTES", "4096")
    get_settings.cache_clear()
    assert _put(client, headers, report_uuid, body=JPEG * 3).status_code == 413


def test_concurrent_duplicate_upload_resolves(
    jigawa_session: Session,
    live,
    store,
    make_agent,
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, _, headers = make_agent()
    report_uuid = _report(client, headers)
    evidence_uuid = str(uuid.uuid4())
    assert _put(client, headers, report_uuid, evidence_uuid=evidence_uuid).status_code == 201

    real_find = evidence_module._find_evidence
    calls = {"n": 0}

    def miss_once(session: Session, ev_uuid: str):
        calls["n"] += 1
        return None if calls["n"] == 1 else real_find(session, ev_uuid)

    monkeypatch.setattr(evidence_module, "_find_evidence", miss_once)
    res = _put(client, headers, report_uuid, evidence_uuid=evidence_uuid)
    assert res.status_code == 200, res.text
    assert res.json()["created"] is False
    assert jigawa_session.exec(select(func.count()).select_from(Evidence)).one() == 1


def test_store_is_write_once(tmp_path: Path) -> None:
    local = LocalEvidenceStore(tmp_path)
    local.put("a/b.jpg", b"1")
    with pytest.raises(FileExistsError):
        local.put("a/b.jpg", b"2")
    assert local.open("a/b.jpg") == b"1"
    with pytest.raises(ValueError):
        local.put("../x", b"1")
    with pytest.raises(ValueError):
        local.put("/etc/x", b"1")


def test_wipe_rehearsal_removes_only_rehearsal(
    jigawa_session: Session,
    store: LocalEvidenceStore,
    make_agent,
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    _, _, headers = make_agent()
    _day(client, admin_headers, "training", "rehearsal")
    rehearsal_report = _report(client, headers)
    assert _put(client, headers, rehearsal_report).status_code == 201
    client.patch(
        "/api/admin/election-days/training", json={"status": "setup"}, headers=admin_headers
    )

    _day(client, admin_headers, "gov-2027", "live")
    live_report = _report(client, headers)
    assert _put(client, headers, live_report).status_code == 201

    live_wipe = client.post(
        "/api/admin/election-days/gov-2027/wipe-rehearsal", headers=admin_headers
    )
    assert live_wipe.status_code == 409

    res = client.post("/api/admin/election-days/training/wipe-rehearsal", headers=admin_headers)
    assert res.status_code == 200, res.text
    assert res.json() == {"reports": 1, "evidence": 1}

    remaining = jigawa_session.exec(select(Report)).all()
    assert [r.uuid for r in remaining] == [live_report]
    files = [p for p in store.root.rglob("*") if p.is_file()]
    assert len(files) == 1 and "gov-2027" in str(files[0])
