"""Groq adapter."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class GroqAdapter(OpenAICompatibleAdapter):
    spec = ProviderSpec(
        id="groq",
        name="Groq",
        base_url="https://api.groq.com/openai/v1",
        key_page="https://console.groq.com/keys",
        free_tier=True,
        default_models=("openai/gpt-oss-20b", "openai/gpt-oss-120b"),
    )
