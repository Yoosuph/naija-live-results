"""Vercel Blob evidence store: private, write-once, same contract as the local store."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from app.config import get_settings
from app.situation.evidence import (
    LocalEvidenceStore,
    VercelBlobEvidenceStore,
    get_evidence_store,
)
from vercel.blob import BlobError, BlobNotFoundError


class FakeBlob:
    """In-memory stand-in for `vercel.blob.sync` (same function names and keywords)."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.calls: list[tuple[str, dict]] = []
        self.race_on_put = False

    def head_blob(self, pathname: str) -> SimpleNamespace:
        if pathname not in self.objects:
            raise BlobNotFoundError()
        return SimpleNamespace(size=len(self.objects[pathname]))

    def put_blob(self, pathname: str, body: bytes, **kwargs) -> SimpleNamespace:
        self.calls.append((pathname, kwargs))
        if self.race_on_put:  # another request stored the same key in between
            self.objects[pathname] = b"winner"
        if pathname in self.objects and not kwargs.get("allow_overwrite"):
            raise BlobError("This blob already exists", status_code=400)
        self.objects[pathname] = bytes(body)
        return SimpleNamespace(pathname=pathname)

    def get_blob(self, pathname: str, *, access: str) -> SimpleNamespace:
        assert access == "private"
        if pathname not in self.objects:
            raise BlobNotFoundError()
        return SimpleNamespace(body=self.objects[pathname])

    def delete_blob(self, pathname: str) -> None:
        self.objects.pop(pathname, None)


def test_put_is_private_never_overwrites_and_keeps_the_key() -> None:
    fake = FakeBlob()
    store = VercelBlobEvidenceStore(client=fake)
    store.put("gov-2027/17-06-01-003/r1/e1-original.jpg", b"\xff\xd8\xffdata")
    pathname, kwargs = fake.calls[0]
    assert pathname == "evidence/gov-2027/17-06-01-003/r1/e1-original.jpg"
    assert kwargs["access"] == "private"
    assert kwargs["allow_overwrite"] is False
    assert kwargs["add_random_suffix"] is False
    assert kwargs["content_type"] == "image/jpeg"
    assert store.open("gov-2027/17-06-01-003/r1/e1-original.jpg") == b"\xff\xd8\xffdata"


def test_put_to_an_existing_key_raises_file_exists_and_keeps_the_original() -> None:
    fake = FakeBlob()
    store = VercelBlobEvidenceStore(client=fake)
    store.put("d/u/r/e-original.jpg", b"first")
    with pytest.raises(FileExistsError):
        store.put("d/u/r/e-original.jpg", b"second")
    assert store.open("d/u/r/e-original.jpg") == b"first"


def test_concurrent_put_of_the_same_key_raises_file_exists() -> None:
    fake = FakeBlob()
    fake.race_on_put = True
    store = VercelBlobEvidenceStore(client=fake)
    with pytest.raises(FileExistsError):
        store.put("d/u/r/e-original.jpg", b"mine")
    assert store.open("d/u/r/e-original.jpg") == b"winner"


def test_other_blob_errors_are_not_hidden() -> None:
    fake = FakeBlob()

    def broken_put(pathname: str, body: bytes, **kwargs) -> None:
        raise BlobError("Service unavailable", status_code=503)

    fake.put_blob = broken_put  # type: ignore[method-assign]
    store = VercelBlobEvidenceStore(client=fake)
    with pytest.raises(BlobError):
        store.put("d/u/r/e-original.jpg", b"x")


def test_delete_and_keys_outside_the_store_are_refused() -> None:
    fake = FakeBlob()
    store = VercelBlobEvidenceStore(client=fake)
    store.put("d/u/r/e-original.jpg", b"x")
    store.delete("d/u/r/e-original.jpg")
    assert fake.objects == {}
    store.delete("d/u/r/e-original.jpg")  # deleting twice is fine
    for bad in ("", "/abs/key.jpg", "../escape.jpg", "d/../../escape.jpg"):
        with pytest.raises(ValueError):
            store.put(bad, b"x")


def test_settings_choose_the_store(monkeypatch: pytest.MonkeyPatch) -> None:
    get_settings.cache_clear()
    monkeypatch.setenv("EVIDENCE_STORE", "vercel-blob")
    try:
        assert isinstance(get_evidence_store(), VercelBlobEvidenceStore)
        monkeypatch.setenv("EVIDENCE_STORE", "local")
        get_settings.cache_clear()
        assert isinstance(get_evidence_store(), LocalEvidenceStore)
    finally:
        get_settings.cache_clear()
