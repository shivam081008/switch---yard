"""Mistral adapter."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class MistralAdapter(OpenAICompatibleAdapter):
    spec = ProviderSpec(
        id="mistral",
        name="Mistral",
        base_url="https://api.mistral.ai/v1",
        key_page="https://console.mistral.ai/api-keys",
        free_tier=True,
        default_models=("mistral-small-latest", "mistral-large-latest", "open-mistral-nemo"),
    )
