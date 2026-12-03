"""Adapter for a user supplied OpenAI compatible endpoint."""

from __future__ import annotations

from .base import OpenAICompatibleAdapter, ProviderSpec


class CustomAdapter(OpenAICompatibleAdapter):
    """Every request must carry a validated https base URL from the user."""

    spec = ProviderSpec(
        id="custom",
        name="Custom OpenAI compatible endpoint",
        base_url="",
        key_page="https://platform.openai.com/docs/api-reference",
        free_tier=False,
        default_models=("gpt-4o-mini",),
        requires_base_url=True,
        capabilities=("text", "image"),
    )

    def endpoint(self, model: str, base_url: str | None = None, stream: bool = True) -> str:
        if not base_url:
            raise ValueError("The custom endpoint needs a base URL.")
        base = base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            return base
        return f"{base}{self.path}"

    def models_url(self, base_url: str | None = None) -> str:
        if not base_url:
            raise ValueError("The custom endpoint needs a base URL.")
        base = base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            base = base[: -len("/chat/completions")]
        return f"{base}/models"
