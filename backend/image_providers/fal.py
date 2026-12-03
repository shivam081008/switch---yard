"""fal image generation adapter."""

from __future__ import annotations

from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, int_or_none, size_pair


class FalImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="fal",
        name="fal",
        base_url="https://fal.run",
        key_page="https://fal.ai/dashboard/keys",
        free_tier=False,
        default_models=("fal-ai/flux/schnell", "fal-ai/flux/dev"),
        supports=("size", "count", "seed", "negative_prompt"),
    )

    def endpoint(self, model: str, base_url: str | None = None) -> str:
        base = (base_url or self.spec.base_url).rstrip("/")
        return f"{base}/{model.strip('/')}"

    def headers(self, key: str) -> dict[str, str]:
        return {
            "Authorization": f"Key {key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        width, height = size_pair(request.size)
        payload: dict[str, Any] = {
            "prompt": request.prompt,
            "image_size": {"width": width, "height": height},
            "num_images": max(1, min(4, request.count)),
            "enable_safety_checker": True,
        }
        if request.negative_prompt:
            payload["negative_prompt"] = request.negative_prompt
        if request.seed is not None:
            payload["seed"] = int(request.seed)
        return payload

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        images: list[RawImage] = []
        entries = body.get("images")
        if isinstance(entries, list):
            for entry in entries:
                if not isinstance(entry, Mapping):
                    continue
                url = entry.get("url")
                if isinstance(url, str) and url:
                    images.append(
                        RawImage(
                            url=url,
                            seed=int_or_none(entry.get("seed")),
                        )
                    )
        return images
