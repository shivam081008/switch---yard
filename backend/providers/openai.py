"""OpenAI adapter."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class OpenAIAdapter(OpenAICompatibleAdapter):
    spec = ProviderSpec(
        id="openai",
        name="OpenAI",
        base_url="https://api.openai.com/v1",
        key_page="https://platform.openai.com/api-keys",
        free_tier=False,
        default_models=("gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"),
        capabilities=("text", "image"),
    )
