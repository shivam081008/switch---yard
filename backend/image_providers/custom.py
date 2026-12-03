"""Adapter for a custom OpenAI compatible images endpoint."""

from __future__ import annotations

from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, openai_images, size_pair


class CustomImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="custom",
        name="Custom OpenAI compatible endpoint",
        base_url="",
        key_page="https://platform.openai.com/docs/api-reference/images",
        free_tier=False,
        default_models=("gpt-image-1",),
        supports=("size", "count", "quality"),
        requires_base_url=True,
    )

    def endpoint(self, model: str, base_url: str | None = None) -> str:
        if not base_url:
            raise ValueError("The custom endpoint needs a base URL.")
        base = base_url.rstrip("/")
        if base.endswith("/images/generations"):
            return base
        return f"{base}/images/generations"

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        width, height = size_pair(request.size)
        options = request.options or {}
        payload: dict[str, Any] = {
            "model": request.model,
            "prompt": request.prompt,
            "n": max(1, min(4, request.count)),
            "size": f"{width}x{height}",
            "response_format": "b64_json",
        }
        if isinstance(options.get("quality"), str) and options["quality"]:
            payload["quality"] = options["quality"]
        return payload

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        return openai_images(body)
