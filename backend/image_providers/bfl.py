"""Black Forest Labs FLUX adapter.

The API answers with a job id and a polling URL, so the service polls the URL
it is given, after the same outbound URL policy has checked it.
"""

from __future__ import annotations

from typing import Any, Mapping

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, int_or_none, size_pair


class BlackForestLabsAdapter(ImageAdapter):
    spec = ImageSpec(
        id="bfl",
        name="Black Forest Labs (FLUX)",
        base_url="https://api.bfl.ai/v1",
        key_page="https://api.bfl.ai/keys",
        free_tier=False,
        default_models=("flux-pro-1.1", "flux-dev"),
        supports=("size", "seed", "count"),
    )
    async_result = True
    poll_attempts = 12
    poll_delay_seconds = 1.0
    # One FLUX job returns one image.
    one_image_per_call = True

    def endpoint(self, model: str, base_url: str | None = None) -> str:
        base = (base_url or self.spec.base_url).rstrip("/")
        return f"{base}/{model.strip('/')}"

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        width, height = size_pair(request.size)
        payload: dict[str, Any] = {
            "prompt": request.prompt,
            "width": width,
            "height": height,
        }
        if request.seed is not None:
            payload["seed"] = int(request.seed)
        return payload

    def polling_url(self, body: Mapping[str, Any]) -> str | None:
        url = body.get("polling_url")
        return str(url) if isinstance(url, str) and url else None

    def parse_poll(self, body: Mapping[str, Any]) -> list[RawImage] | None:
        status = str(body.get("status") or "").lower()
        if status not in {"ready", "completed", "succeeded", "success"}:
            return None
        result = body.get("result")
        if not isinstance(result, Mapping):
            return []
        url = result.get("sample") or result.get("image")
        if not isinstance(url, str) or not url:
            return []
        return [
            RawImage(
                url=url,
                seed=int_or_none(result.get("seed")),
            )
        ]

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        return self.parse_poll(body) or []
