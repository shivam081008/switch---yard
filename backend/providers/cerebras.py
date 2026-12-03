"""Cerebras adapter."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class CerebrasAdapter(OpenAICompatibleAdapter):
    spec = ProviderSpec(
        id="cerebras",
        name="Cerebras",
        base_url="https://api.cerebras.ai/v1",
        key_page="https://cloud.cerebras.ai",
        free_tier=True,
        default_models=("llama3.3-70b", "llama3.1-8b"),
    )
