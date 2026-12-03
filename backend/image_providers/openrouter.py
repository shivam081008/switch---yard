"""OpenRouter image generation adapter."""

from __future__ import annotations

from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, openai_images, aspect_pair


class OpenRouterImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="openrouter",
        name="OpenRouter",
        base_url="https://openrouter.ai/api/v1",
        key_page="https://openrouter.ai/keys",
        free_tier=False,
        default_models=(
            "google/gemini-2.5-flash-image",
            "openai/gpt-image-1",
        ),
        supports=("aspect_ratio", "count"),
    )
    extra_headers = {"X-Title": "Switchyard"}

    def headers(self, key: str) -> dict[str, str]:
        headers = super().headers(key)
        headers.update(self.extra_headers)
        return headers

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        width, height = aspect_pair(request.aspect_ratio)
        return {
            "model": request.model,
            "prompt": request.prompt,
            "n": max(1, min(4, request.count)),
            "aspect_ratio": f"{width}:{height}",
            "response_format": "b64_json",
        }

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        return openai_images(body)
