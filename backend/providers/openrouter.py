"""OpenRouter adapter."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class OpenRouterAdapter(OpenAICompatibleAdapter):
    spec = ProviderSpec(
        id="openrouter",
        name="OpenRouter",
        base_url="https://openrouter.ai/api/v1",
        key_page="https://openrouter.ai/keys",
        free_tier=True,
        default_models=(
            "meta-llama/llama-3.3-70b-instruct",
            "google/gemini-2.0-flash-001",
            "openai/gpt-4o-mini",
        ),
        capabilities=("text", "image"),
    )
    extra_headers = {"X-Title": "Switchyard"}
