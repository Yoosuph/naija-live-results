"""Evidence (photos, video, voice notes): hashed on arrival, stored write-once.

The SHA-256 of the exact bytes received is recorded before storing, so an evidence
pack can later prove a file is unaltered. Development writes to local disk; production on
Vercel writes to a private Vercel Blob store. Both go through the `EvidenceStore` protocol.
"""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from pathlib import Path
from posixpath import normpath
from typing import Any, Literal, Protocol
from uuid import UUID

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.auth import ensure_utc
from app.config import get_settings
from app.models import Agent, ElectionDay, Evidence, Report

ALLOWED_CONTENT_TYPES: dict[str, set[str]] = {
    "photo": {"image/jpeg", "image/png", "image/webp"},
    "video": {"video/mp4", "video/webm"},
    "audio": {"audio/webm", "audio/mp4", "audio/mpeg"},
}
# Which sniffed container types are acceptable for each declared content type.
_COMPATIBLE_SNIFF: dict[str, set[str]] = {
    "image/jpeg": {"image/jpeg"},
    "image/png": {"image/png"},
    "image/webp": {"image/webp"},
    "video/mp4": {"video/mp4"},
    "video/webm": {"video/webm"},
    "audio/webm": {"video/webm"},
    "audio/mp4": {"video/mp4"},
    "audio/mpeg": {"audio/mpeg"},
}
_EXTENSIONS: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "audio/webm": ".weba",
    "audio/mp4": ".m4a",
    "audio/mpeg": ".mp3",
}


class EvidenceError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class EvidenceStore(Protocol):
    def put(self, key: str, data: bytes) -> None: ...

    def delete(self, key: str) -> None: ...

    def open(self, key: str) -> bytes: ...


class LocalEvidenceStore:
    """Write-once files under `root` (development and single-host deployments)."""

    def __init__(self, root: Path) -> None:
        self.root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not key or Path(key).is_absolute() or not path.is_relative_to(self.root):
            raise ValueError(f"Evidence key outside the store: {key!r}")
        return path

    def put(self, key: str, data: bytes) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as fh:
            fh.write(data)

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)

    def open(self, key: str) -> bytes:
        return self._path(key).read_bytes()


_CONTENT_TYPE_BY_EXTENSION = {ext: ctype for ctype, ext in _EXTENSIONS.items()}


class VercelBlobEvidenceStore:
    """Write-once files in a private Vercel Blob store (serverless has no lasting disk).

    Credentials come from the environment (`BLOB_READ_WRITE_TOKEN`, or the store linked to
    the Vercel project). Blobs are private: they are read back only through this API.
    """

    def __init__(self, client: Any | None = None, prefix: str = "evidence/") -> None:
        if client is None:
            from vercel.blob import sync as client
        self._blob = client
        self._prefix = prefix

    def _pathname(self, key: str) -> str:
        clean = normpath(key) if key else ""
        if not key or key.startswith("/") or clean != key or clean.startswith(".."):
            raise ValueError(f"Evidence key outside the store: {key!r}")
        return f"{self._prefix}{key}"

    def _exists(self, pathname: str) -> bool:
        from vercel.blob import BlobNotFoundError

        try:
            self._blob.head_blob(pathname)
        except BlobNotFoundError:
            return False
        return True

    def put(self, key: str, data: bytes) -> None:
        from vercel.blob import BlobError

        pathname = self._pathname(key)
        if self._exists(pathname):
            raise FileExistsError(key)
        extension = "." + key.rsplit(".", 1)[-1] if "." in key else ""
        try:
            self._blob.put_blob(
                pathname,
                data,
                access="private",
                add_random_suffix=False,
                allow_overwrite=False,
                content_type=_CONTENT_TYPE_BY_EXTENSION.get(extension),
            )
        except BlobError:
            # A concurrent upload of the same file ID may have won; anything else is real.
            if self._exists(pathname):
                raise FileExistsError(key) from None
            raise

    def delete(self, key: str) -> None:
        self._blob.delete_blob(self._pathname(key))

    def open(self, key: str) -> bytes:
        return bytes(self._blob.get_blob(self._pathname(key), access="private").body)


def get_evidence_store() -> EvidenceStore:
    settings = get_settings()
    if settings.EVIDENCE_STORE == "vercel-blob":
        return VercelBlobEvidenceStore()
    return LocalEvidenceStore(Path(settings.EVIDENCE_DIR))


def sniff_content_type(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp":
        return "video/mp4"
    if data.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    if data.startswith(b"ID3") or data[:2] in (b"\xff\xfb", b"\xff\xf3"):
        return "audio/mpeg"
    return None


def _find_evidence(session: Session, evidence_uuid: str) -> Evidence | None:
    return session.exec(select(Evidence).where(Evidence.uuid == evidence_uuid)).first()


def _resolve_duplicate(existing: Evidence, sha256: str) -> tuple[Evidence, bool]:
    if existing.sha256 != sha256:
        raise EvidenceError(409, "This file ID was already used for a different file")
    return existing, False


def save_evidence(
    session: Session,
    store: EvidenceStore,
    *,
    uploader: Agent,
    evidence_uuid: UUID,
    report_uuid: UUID,
    kind: str,
    variant: Literal["original", "preview"],
    content_type: str,
    data: bytes,
    capture_time: datetime | None,
    now: datetime | None = None,
) -> tuple[Evidence, bool]:
    ev_uuid = str(evidence_uuid)
    sha256 = hashlib.sha256(data).hexdigest()

    existing = _find_evidence(session, ev_uuid)
    if existing is not None:
        return _resolve_duplicate(existing, sha256)

    report = session.exec(select(Report).where(Report.uuid == str(report_uuid))).first()
    if report is None:
        raise EvidenceError(404, "Report not found yet; send the report first")
    if uploader.id not in (report.agent_id, report.entered_by_agent_id):
        raise EvidenceError(403, "You can only add evidence to your own reports")

    declared = content_type.split(";", 1)[0].strip().lower()
    if declared not in ALLOWED_CONTENT_TYPES.get(kind, set()):
        raise EvidenceError(415, f"{declared or 'This file type'} is not accepted for {kind}")
    if sniff_content_type(data) not in _COMPATIBLE_SNIFF[declared]:
        raise EvidenceError(415, "The file contents do not match its type")

    day = session.get(ElectionDay, report.election_day_id)
    day_slug = day.slug if day is not None else "unknown-day"
    key = (
        f"{day_slug}/{report.unit_code.replace('/', '-')}/{report.uuid}/"
        f"{ev_uuid}-{variant}{_EXTENSIONS[declared]}"
    )

    wrote_file = False
    try:
        store.put(key, data)
        wrote_file = True
    except FileExistsError:
        # A concurrent or interrupted upload of the same file ID already stored bytes.
        winner = _find_evidence(session, ev_uuid)
        if winner is not None:
            return _resolve_duplicate(winner, sha256)
        if hashlib.sha256(store.open(key)).hexdigest() != sha256:
            raise EvidenceError(409, "This file ID was already used for a different file") from None

    evidence = Evidence(
        uuid=ev_uuid,
        report_uuid=report.uuid,
        kind=kind,
        variant=variant,
        storage_key=key,
        sha256=sha256,
        size_bytes=len(data),
        content_type=declared,
        capture_time=ensure_utc(capture_time),
        server_time=ensure_utc(now) or datetime.now(UTC),
        uploaded_by_agent_id=uploader.id or 0,
    )
    session.add(evidence)
    try:
        session.commit()
    except IntegrityError:
        session.rollback()
        winner = _find_evidence(session, ev_uuid)
        if winner is None:
            raise
        if wrote_file and winner.storage_key != key:
            store.delete(key)
        return _resolve_duplicate(winner, sha256)
    session.refresh(evidence)
    return evidence, True


def wipe_rehearsal(session: Session, store: EvidenceStore, day: ElectionDay) -> dict[str, int]:
    """Delete a day's rehearsal reports, their evidence rows and stored files."""
    reports = session.exec(
        select(Report).where(Report.election_day_id == day.id, Report.is_rehearsal == True)  # noqa: E712
    ).all()
    uuids = [r.uuid for r in reports]
    evidence = (
        session.exec(select(Evidence).where(col(Evidence.report_uuid).in_(uuids))).all()
        if uuids
        else []
    )
    for ev in evidence:
        store.delete(ev.storage_key)
        session.delete(ev)
    for report in reports:
        session.delete(report)
    return {"reports": len(reports), "evidence": len(evidence)}
