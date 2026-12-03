"""Image provider registry."""

from __future__ import annotations

from .base import ImageAdapter, ImageSpec
from .bfl import BlackForestLabsAdapter
from .custom import CustomImageAdapter
from .fal import FalImageAdapter
from .google import GoogleImageAdapter
from .openai import OpenAIImageAdapter
from .openrouter import OpenRouterImageAdapter
from .stability import StabilityImageAdapter
from .together import TogetherImageAdapter
from .xai import XaiImageAdapter

IMAGE_ADAPTERS: dict[str, ImageAdapter] = {
    adapter.spec.id: adapter
    for adapter in (
        OpenAIImageAdapter(),
        GoogleImageAdapter(),
        StabilityImageAdapter(),
        BlackForestLabsAdapter(),
        XaiImageAdapter(),
        TogetherImageAdapter(),
        FalImageAdapter(),
        OpenRouterImageAdapter(),
        CustomImageAdapter(),
    )
}

IMAGE_PROVIDER_IDS: frozenset[str] = frozenset(IMAGE_ADAPTERS)


def get_image_adapter(provider_id: str) -> ImageAdapter:
    adapter = IMAGE_ADAPTERS.get(provider_id)
    if adapter is None:
        from ..providers.base import UpstreamFailure

        raise UpstreamFailure(
            "request_error",
            "That provider does not offer image generation on this server.",
        )
    return adapter


def image_provider_list() -> list[dict]:
    return [IMAGE_ADAPTERS[key].spec.public_dict() for key in sorted(IMAGE_ADAPTERS)]


def image_spec(provider_id: str) -> ImageSpec:
    return get_image_adapter(provider_id).spec
