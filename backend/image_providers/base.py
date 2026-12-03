"""Image generation adapter interface.

Each adapter turns one normalised request into a provider shaped body and turns
the provider response into `RawImage` entries. Bytes are never written to disk
and no prompt is logged. Providers that return a URL leave the download to the
service, which applies the outbound URL policy once, in one place.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

SUPPORTED_OPTIONS = (
    "negative_prompt",
    "size",
    "aspect_ratio",
    "count",
    "seed",
    "style",
    "quality",
)

MAX_IMAGES = 4
MIN_IMAGES = 1
DEFAULT_SIZE = "1024x1024"
MAX_PROMPT_CHARS = 4000
MAX_NEGATIVE_CHARS = 2000


@dataclass(frozen=True)
class ImageSpec:
    id: str
    name: str
    base_url: str
    key_page: str
    free_tier: bool
    default_models: tuple[str, ...]
    supports: tuple[str, ...]
    requires_base_url: bool = False
    capabilities: tuple[str, ...] = ("image",)

    def public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "defaultModels": list(self.default_models),
            "freeTier": self.free_tier,
            "keyPage": self.key_page,
            "requiresBaseUrl": self.requires_base_url,
            "capabilities": list(self.capabilities),
            "supports": list(self.supports),
            "unit": "images",
        }


@dataclass
class ImageRequest:
    model: str
    prompt: str
    negative_prompt: str | None = None
    size: str | None = None
    aspect_ratio: str | None = None
    count: int = 1
    seed: int | None = None
    options: Mapping[str, Any] | None = None
    base_url: str | None = None


@dataclass
class RawImage:
    """One image as the provider returned it: bytes, a URL, or both missing."""

    data: bytes | None = None
    url: str | None = None
    mime: str | None = None
    seed: int | None = None
    revised_prompt: str | None = None


def size_pair(value: str | None, default: str = DEFAULT_SIZE) -> tuple[int, int]:
    """Read a WxH size string, falling back to the default."""
    text = str(value or default).strip().lower().replace(" ", "")
    if "x" in text:
        width, _, height = text.partition("x")
        try:
            return max(64, min(4096, int(width))), max(64, min(4096, int(height)))
        except ValueError:
            pass
    return size_pair(default)


def aspect_pair(value: str | None, default: str = "1:1") -> tuple[int, int]:
    text = str(value or default).strip()
    if ":" in text:
        left, _, right = text.partition(":")
        try:
            return max(1, int(left)), max(1, int(right))
        except ValueError:
            pass
    return aspect_pair(default)


def int_or_none(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


class ImageAdapter:
    """Base class with the small amount of shared behaviour."""

    spec: ImageSpec
    multipart = False
    async_result = False
    poll_attempts = 10
    poll_delay_seconds = 1.0
    # True when one provider call can only ever return one image, so the
    # service repeats the call to satisfy the requested count.
    one_image_per_call = False

    def endpoint(self, model: str, base_url: str | None = None) -> str:
        base = (base_url or self.spec.base_url).rstrip("/")
        return f"{base}/images/generations"

    def headers(self, key: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        raise NotImplementedError

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        raise NotImplementedError

    def polling_url(self, body: Mapping[str, Any]) -> str | None:
        return None

    def parse_poll(self, body: Mapping[str, Any]) -> list[RawImage] | None:
        """Return images once a job is ready, or None while it is still running."""
        return None

    def test_request(self, request: ImageRequest) -> ImageRequest:
        """The cheapest request that still proves the key can generate."""
        return ImageRequest(
            model=request.model,
            prompt="A single grey square on a white background.",
            size=request.size or "256x256",
            count=1,
        )


def openai_images(body: Mapping[str, Any], *, seed: int | None = None) -> list[RawImage]:
    """Read the OpenAI shaped image response used by several providers."""
    images: list[RawImage] = []
    data = body.get("data")
    if not isinstance(data, Sequence) or isinstance(data, (str, bytes)):
        return images
    for entry in data:
        if not isinstance(entry, Mapping):
            continue
        revised = entry.get("revised_prompt")
        revised_prompt = str(revised)[:2000] if isinstance(revised, str) else None
        entry_seed = (
            int_or_none(entry.get("seed"))
            if entry.get("seed") is not None
            else seed
        )
        encoded = entry.get("b64_json") or entry.get("b64")
        if isinstance(encoded, str) and encoded:
            try:
                images.append(
                    RawImage(
                        data=base64.b64decode(encoded, validate=True),
                        seed=entry_seed,
                        revised_prompt=revised_prompt,
                    )
                )
            except (ValueError, TypeError):
                continue
            continue
        url = entry.get("url")
        if isinstance(url, str) and url:
            images.append(
                RawImage(url=url, seed=entry_seed, revised_prompt=revised_prompt)
            )
    return images
