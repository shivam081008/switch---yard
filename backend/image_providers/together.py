"""Together AI image generation adapter."""

from __future__ import annotations

from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, openai_images, size_pair


class TogetherImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="together",
        name="Together AI",
        base_url="https://api.together.xyz/v1",
        key_page="https://api.together.ai/settings/api-keys",
        free_tier=True,
        default_models=(
            "black-forest-labs/FLUX.1-schnell-Free",
            "black-forest-labs/FLUX.1-schnell",
        ),
        supports=("size", "count", "seed"),
    )

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        width, height = size_pair(request.size)
        payload: dict[str, Any] = {
            "model": request.model,
            "prompt": request.prompt,
            "width": width,
            "height": height,
            "n": max(1, min(4, request.count)),
            "response_format": "b64_json",
        }
        if request.seed is not None:
            payload["seed"] = int(request.seed)
        return payload

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        return openai_images(body)
