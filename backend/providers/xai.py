"""xAI adapter."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class XaiAdapter(OpenAICompatibleAdapter):
    spec = ProviderSpec(
        id="xai",
        name="xAI",
        base_url="https://api.x.ai/v1",
        key_page="https://console.x.ai",
        free_tier=False,
        default_models=("grok-2-latest", "grok-3-mini"),
        capabilities=("text", "image"),
    )
