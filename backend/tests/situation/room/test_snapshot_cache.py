from __future__ import annotations

import threading
import time
from datetime import UTC, datetime

from app.config import get_settings
from app.situation.room import snapshot


def test_concurrent_polls_share_one_build(monkeypatch) -> None:
    """Room screens polling at the same moment must not each rebuild the snapshot."""
    builds = 0
    lock = threading.Lock()

    def slow_build(session, day, mark, *, now, settings):
        nonlocal builds
        with lock:
            builds += 1
        time.sleep(0.2)
        return f"snapshot-{mark}"

    monkeypatch.setattr(snapshot, "watermark", lambda session, day, now: "mark-1")
    monkeypatch.setattr(snapshot, "_build", slow_build)
    snapshot.clear_cache()

    results: list[object] = []

    def poll() -> None:
        results.append(
            snapshot.load_snapshot(None, None, now=datetime.now(UTC), settings=get_settings())  # type: ignore[arg-type]
        )

    threads = [threading.Thread(target=poll) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert builds == 1
    assert results == ["snapshot-mark-1"] * 6
