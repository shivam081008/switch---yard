"""DeepSeek adapter."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class DeepSeekAdapter(OpenAICompatibleAdapter):
    spec = ProviderSpec(
        id="deepseek",
        name="DeepSeek",
        base_url="https://api.deepseek.com/v1",
        key_page="https://platform.deepseek.com/api_keys",
        free_tier=False,
        default_models=("deepseek-chat", "deepseek-reasoner"),
    )
