"""Stability AI image generation adapter (stable-image HTTP API)."""

from __future__ import annotations

import base64
from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, aspect_pair


class StabilityImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="stability",
        name="Stability AI",
        base_url="https://api.stability.ai/v2beta",
        key_page="https://platform.stability.ai/account/keys",
        free_tier=False,
        default_models=("core", "sd3.5-large"),
        supports=("negative_prompt", "aspect_ratio", "seed", "count"),
    )
    multipart = True
    # The stable-image endpoint generates one image per call.
    one_image_per_call = True

    def endpoint(self, model: str, base_url: str | None = None) -> str:
        base = (base_url or self.spec.base_url).rstrip("/")
        if "/stable-image/generate/" in base:
            return base
        return f"{base}/stable-image/generate/{model}"

    def headers(self, key: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {key}",
            "Accept": "application/json",
        }

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        width, height = aspect_pair(request.aspect_ratio)
        payload: dict[str, Any] = {
            "prompt": request.prompt,
            "output_format": "png",
            "aspect_ratio": f"{width}:{height}",
        }
        if request.negative_prompt:
            payload["negative_prompt"] = request.negative_prompt
        if request.seed is not None:
            payload["seed"] = int(request.seed)
        return payload

    def test_request(self, request: ImageRequest) -> ImageRequest:
        return ImageRequest(model=request.model, prompt="A plain grey square.", count=1)

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        encoded = body.get("image")
        if not isinstance(encoded, str) or not encoded:
            return []
        try:
            data = base64.b64decode(encoded, validate=True)
        except (ValueError, TypeError):
            return []
        seed = body.get("seed")
        return [
            RawImage(
                data=data,
                seed=int(seed) if isinstance(seed, int) else None,
            )
        ]
