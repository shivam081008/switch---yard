"""OpenAI image generation adapter."""

from __future__ import annotations

from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, openai_images, size_pair


class OpenAIImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="openai",
        name="OpenAI",
        base_url="https://api.openai.com/v1",
        key_page="https://platform.openai.com/api-keys",
        free_tier=False,
        default_models=("gpt-image-1", "dall-e-3"),
        supports=("size", "count", "quality", "style"),
    )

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
        if isinstance(options.get("style"), str) and options["style"]:
            payload["style"] = options["style"]
        return payload

    def test_request(self, request: ImageRequest) -> ImageRequest:
        return ImageRequest(
            model=request.model,
            prompt="A plain grey square.",
            size="1024x1024",
            count=1,
        )

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        return openai_images(body)
