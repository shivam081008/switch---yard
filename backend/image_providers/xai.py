"""xAI image generation adapter."""

from __future__ import annotations

from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, openai_images, aspect_pair


class XaiImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="xai",
        name="xAI",
        base_url="https://api.x.ai/v1",
        key_page="https://console.x.ai",
        free_tier=False,
        default_models=("grok-2-image",),
        supports=("count", "aspect_ratio"),
    )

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
