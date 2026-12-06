from __future__ import annotations

from app.ingest.adapters.demo_simulator import DemoSimulatorAdapter
from app.ingest.adapters.inec_irev import InecIrevAdapter
from app.ingest.adapters.llm_extraction import LlmExtractionAdapter
from app.ingest.adapters.media_liveblog import MediaLiveblogAdapter
from app.ingest.adapters.partner_json import PartnerJsonFeedAdapter
from app.ingest.base import SourceAdapter


class AdapterRegistry:
    def __init__(self) -> None:
        self._adapters: dict[str, SourceAdapter] = {}

    def register(self, adapter: SourceAdapter) -> None:
        self._adapters[adapter.id] = adapter

    def get(self, adapter_id: str) -> SourceAdapter:
        if adapter_id not in self._adapters:
            raise KeyError(f"Unknown adapter: {adapter_id}")
        return self._adapters[adapter_id]

    def list(self) -> list[SourceAdapter]:
        return list(self._adapters.values())


def build_default_registry() -> AdapterRegistry:
    registry = AdapterRegistry()
    registry.register(InecIrevAdapter())
    registry.register(MediaLiveblogAdapter())
    registry.register(PartnerJsonFeedAdapter())
    registry.register(LlmExtractionAdapter())
    registry.register(DemoSimulatorAdapter())
    return registry


default_registry = build_default_registry()
