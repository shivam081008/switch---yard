"""Provider registry. Adding a provider means adding one adapter file and one line."""

from __future__ import annotations

from .anthropic import AnthropicAdapter
from .base import Adapter, ProviderSpec, UpstreamFailure
from .cerebras import CerebrasAdapter
from .custom import CustomAdapter
from .deepseek import DeepSeekAdapter
from .google import GoogleAdapter
from .groq import GroqAdapter
from .mistral import MistralAdapter
from .openai import OpenAIAdapter
from .openrouter import OpenRouterAdapter
from .xai import XaiAdapter

ADAPTERS: dict[str, Adapter] = {
    adapter.spec.id: adapter
    for adapter in (
        OpenAIAdapter(),
        AnthropicAdapter(),
        GoogleAdapter(),
        MistralAdapter(),
        GroqAdapter(),
        OpenRouterAdapter(),
        DeepSeekAdapter(),
        XaiAdapter(),
        CerebrasAdapter(),
        CustomAdapter(),
    )
}

ALLOW_LIST: frozenset[str] = frozenset(ADAPTERS)


def get_adapter(provider_id: str) -> Adapter:
    adapter = ADAPTERS.get(provider_id)
    if adapter is None:
        raise UpstreamFailure(
            "request_error",
            "That provider is not supported by this server.",
        )
    return adapter


def provider_list() -> list[dict]:
    return [ADAPTERS[key].spec.public_dict() for key in sorted(ADAPTERS)]


def provider_spec(provider_id: str) -> ProviderSpec:
    return get_adapter(provider_id).spec
