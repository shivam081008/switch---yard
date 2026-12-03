"""Upstream call orchestration: streaming chat, key test and summarization.

Nothing in here writes to disk, logs request content or keeps a key after the
call returns. The key lives in a local variable for the length of one request.
"""

from __future__ import annotations

import codecs
from typing import Any, AsyncIterator, Mapping, Sequence

import httpx

from . import http_client
from .config import Settings
from .providers.base import (
    Adapter,
    SseBuffer,
    UpstreamFailure,
    classify_exception,
    classify_status,
    usage_from_headers,
)
from .security import BlockedURLError, validate_outbound_url

SUMMARY_INSTRUCTION = (
    "Summarize the conversation below in at most 150 words. Keep the names, "
    "decisions, numbers and constraints that later replies may depend on. "
    "Write the summary in the same language as the conversation itself, "
    "never in another language. "
    "Write the summary as plain prose and reply with nothing else."
)

ENHANCE_INSTRUCTION = (
    "You rewrite one draft prompt so an AI assistant can follow it better.\n"
    "Return only the rewritten prompt.\n\n"
    "Rules:\n"
    "- Keep the writer's exact intent, their language and every fact, name, "
    "number, file name, link and constraint they gave.\n"
    "- Never invent facts, names, numbers, links or requirements.\n"
    "- State the goal in the first line so it cannot be missed.\n"
    "- Add structure that is missing and useful: role, context, task, "
    "constraints, desired output format and tone. Add examples only when they "
    "clearly help.\n"
    "- If a detail is needed but was not given, mark it as an assumption the "
    "writer can edit, on its own short line, for example: Assumption: the "
    "answer is plain text. Edit this line if needed.\n"
    "- Stay concise and do not pad with generic advice.\n"
    "- Output the prompt itself only: no commentary, no preamble, no quotation "
    "marks around it and no code fences."
)


IMAGE_ENHANCE_INSTRUCTION = (
    "You rewrite one draft image prompt so an image model can follow it better.\n"
    "Return only the rewritten prompt.\n\n"
    "Rules:\n"
    "- Keep the writer's exact intent, their language and every detail they gave: "
    "subject, style, colours, mood, composition, text and exclusions.\n"
    "- Never invent specific people, brands, logos, readable text or facts.\n"
    "- Add useful structure in flowing prose or short labelled lines: subject, "
    "style or medium, composition, lighting, lens or camera, colour palette, "
    "mood, aspect ratio hints and what to avoid.\n"
    "- Mark anything you add that the writer did not state as an assumption on "
    "its own short line, for example: Assumption: soft window light. Edit this "
    "line if needed.\n"
    "- Do not add camera settings that fight the requested style, and do not pad "
    "with generic advice.\n"
    "- Output the prompt itself only: no commentary, no preamble, no quotation "
    "marks around it and no code fences."
)


def _retry_after(response: Any) -> int | None:
    headers = getattr(response, "headers", None) or {}
    raw = headers.get("retry-after")
    if raw is None:
        return None
    try:
        return max(0, int(float(str(raw).strip())))
    except (TypeError, ValueError):
        return None


def prepare_target(
    adapter: Adapter,
    *,
    model: str,
    base_url: str | None,
    stream: bool,
) -> tuple[str, dict[str, str], dict[str, str]]:
    """Return the request URL, extra headers and transport extensions.

    For the custom endpoint the name is resolved and checked once, and the
    connection is pinned to the checked address through the URL itself plus the
    TLS server name, so a changed DNS answer cannot redirect the call.
    """
    if adapter.spec.requires_base_url:
        if not base_url:
            raise UpstreamFailure(
                "request_error",
                "The custom endpoint needs a base URL.",
            )
        try:
            target = validate_outbound_url(base_url)
        except BlockedURLError as exc:
            raise UpstreamFailure("request_error", str(exc)) from exc
        url = adapter.endpoint(model, target.url, stream=stream)
        return url, {"Host": target.host_header}, target.request_extensions()
    url = adapter.endpoint(model, None, stream=stream)
    return url, {}, {}


def _messages_as_dicts(messages: Sequence[Mapping[str, Any]]) -> list[dict[str, str]]:
    return [
        {"role": str(m.get("role", "user")), "content": str(m.get("content", ""))}
        for m in messages
    ]


async def stream_chat(
    settings: Settings,
    adapter: Adapter,
    *,
    model: str,
    messages: Sequence[Mapping[str, Any]],
    system: str | None,
    temperature: float,
    max_tokens: int,
    key: str,
    base_url: str | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Yield normalized chunk, usage and done events from one provider call."""
    if not key or not key.strip():
        raise UpstreamFailure(
            "key_rejected", "No API key was sent with this request."
        )

    url, extra_headers, extensions = prepare_target(
        adapter, model=model, base_url=base_url, stream=True
    )
    headers = adapter.headers(key.strip())
    headers.update(extra_headers)
    payload = adapter.chat_payload(
        model,
        _messages_as_dicts(messages),
        system,
        temperature,
        max_tokens,
        stream=True,
    )
    client = http_client.build_client(settings)
    decoder = codecs.getincrementaldecoder("utf-8")("replace")
    buffer = SseBuffer()
    saw_done = False

    try:
        async with client.stream(
            "POST",
            url,
            headers=headers,
            json=payload,
            extensions=extensions,
        ) as response:
            if response.status_code >= 300:
                raw_body = await response.aread()
                snippet = raw_body[:4000].decode("utf-8", "replace")
                raise classify_status(
                    response.status_code, snippet, _retry_after(response)
                )
            window = usage_from_headers(response.headers)
            if window is not None:
                yield {"type": "usage_limit", **window.public_dict()}
            async for chunk in response.aiter_bytes():
                for frame in buffer.feed(decoder.decode(chunk)):
                    for event in adapter.parse_stream_payload(frame):
                        if event.get("type") == "done":
                            saw_done = True
                            continue
                        if event.get("type") == "usage":
                            event = {
                                "type": "usage",
                                "input_tokens": event.get("input_tokens"),
                                "output_tokens": event.get("output_tokens"),
                            }
                        yield event
            for frame in buffer.flush():
                for event in adapter.parse_stream_payload(frame):
                    if event.get("type") == "done":
                        saw_done = True
                        continue
                    yield event
    except UpstreamFailure:
        raise
    except httpx.HTTPError as exc:
        raise classify_exception(exc) from exc
    finally:
        closer = getattr(client, "aclose", None)
        if closer is not None:
            await closer()

    if not saw_done:
        raise UpstreamFailure(
            "switch",
            "The provider stopped sending before the answer was finished.",
            retry_after_seconds=0,
        )
    yield {"type": "done"}


async def test_key(
    settings: Settings,
    adapter: Adapter,
    *,
    key: str,
    model: str,
    base_url: str | None = None,
) -> dict[str, str]:
    """Make the smallest possible call to check a key."""
    if not key or not key.strip():
        return {"status": "invalid", "message": "No API key was entered."}

    resolved_model = model.strip() or (
        adapter.spec.default_models[0] if adapter.spec.default_models else ""
    )
    if not resolved_model:
        return {"status": "error", "message": "Enter a model name first."}

    try:
        url, extra_headers, extensions = prepare_target(
            adapter, model=resolved_model, base_url=base_url, stream=False
        )
    except UpstreamFailure as exc:
        return {"status": "error", "message": exc.message}

    headers = adapter.headers(key.strip())
    headers.update(extra_headers)
    client = http_client.build_client(settings)
    try:
        response = await client.post(
            url,
            headers=headers,
            json=adapter.test_payload(resolved_model),
            extensions=extensions,
        )
    except httpx.TimeoutException:
        return {
            "status": "error",
            "message": "The provider did not answer in time. Try again.",
        }
    except httpx.HTTPError:
        return {
            "status": "error",
            "message": "The provider could not be reached from this server.",
        }
    finally:
        closer = getattr(client, "aclose", None)
        if closer is not None:
            await closer()

    status = response.status_code
    if status == 200:
        return {"status": "valid", "message": "The provider accepted this key."}
    if status in (401, 403):
        return {"status": "invalid", "message": "The provider rejected this key."}
    if status == 429:
        return {
            "status": "rate_limited",
            "message": "The key works, but the provider is rate limiting requests right now.",
        }
    if status == 404:
        return {
            "status": "error",
            "message": "The provider does not know this model name. Check the model field.",
        }
    if status in (400, 422):
        return {
            "status": "error",
            "message": "The provider refused the test request. Check the model name and endpoint.",
        }
    if status >= 500:
        return {
            "status": "error",
            "message": "The provider is having trouble right now. Try again later.",
        }
    return {
        "status": "error",
        "message": f"The provider answered with HTTP {status}.",
    }


NON_CHAT_MODEL_HINTS = (
    "embedding",
    "embed",
    "tts",
    "text-to-speech",
    "whisper",
    "transcribe",
    "speech",
    "audio",
    "moderation",
    "guard",
    "rerank",
    "image",
    "video",
    "realtime",
)


def is_chat_model(model_id: str) -> bool:
    """Keep only ids that can answer a chat request, in list order."""
    lowered = model_id.lower()
    return not any(hint in lowered for hint in NON_CHAT_MODEL_HINTS)


def filter_chat_models(model_ids: Sequence[str]) -> list[str]:
    """Drop non chat models and duplicates, keeping the provider's order."""
    seen: set[str] = set()
    kept: list[str] = []
    for model_id in model_ids:
        cleaned = model_id.strip()
        if not cleaned or cleaned in seen or not is_chat_model(cleaned):
            continue
        seen.add(cleaned)
        kept.append(cleaned)
    return kept


def _image_default_models(adapter: Adapter) -> tuple[str, ...]:
    """Curated image models for a provider, from the image registry when known."""
    try:
        from .image_providers.registry import IMAGE_ADAPTERS
    except Exception:
        return adapter.spec.default_models
    image_adapter = IMAGE_ADAPTERS.get(adapter.spec.id)
    if image_adapter is None:
        return adapter.spec.default_models
    return image_adapter.spec.default_models


def suggest_model(preferred: Sequence[str], models: Sequence[str]) -> str | None:
    """First preferred model the provider still lists, else its first chat model."""
    for candidate in preferred:
        if candidate in models:
            return candidate
    return models[0] if models else None


def _models_target(
    adapter: Adapter, base_url: str | None
) -> tuple[str, dict[str, str], dict[str, str]]:
    """Return the model list URL, extra headers and transport extensions.

    Mirrors prepare_target: a custom endpoint is validated and pinned once,
    built in providers use their fixed address.
    """
    if adapter.spec.requires_base_url:
        if not base_url:
            raise UpstreamFailure(
                "request_error",
                "The custom endpoint needs a base URL.",
            )
        try:
            target = validate_outbound_url(base_url)
        except BlockedURLError as exc:
            raise UpstreamFailure("request_error", str(exc)) from exc
        url = adapter.models_url(target.url)
        return url, {"Host": target.host_header}, target.request_extensions()
    return adapter.models_url(None), {}, {}


def _dedupe_models(model_ids: Sequence[str]) -> list[str]:
    """Drop blanks and duplicates, keeping the provider's order."""
    seen: set[str] = set()
    kept: list[str] = []
    for model_id in model_ids:
        cleaned = model_id.strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        kept.append(cleaned)
    return kept


async def list_provider_models(
    settings: Settings,
    adapter: Adapter,
    *,
    key: str,
    base_url: str | None = None,
    kind: str = "text",
) -> dict[str, Any]:
    """Ask the provider which models this key can use.

    With kind "image" only image models are listed, and the suggestion
    prefers the provider's image defaults. Image-only providers have no
    entry in the text registry, so their callers keep the curated image
    defaults instead of asking here.

    The key lives in a local variable for the length of one request, exactly
    as in test_key. A provider that does not offer a model list reports an
    error, and the caller keeps the model name it already had.
    """
    kind = kind if kind in {"text", "image"} else "text"
    if not key or not key.strip():
        return {
            "status": "invalid",
            "models": [],
            "suggested": None,
            "message": "No API key was entered.",
        }
    try:
        url, extra_headers, extensions = _models_target(adapter, base_url)
    except UpstreamFailure as exc:
        return {
            "status": "error",
            "models": [],
            "suggested": None,
            "message": exc.message,
        }
    headers = adapter.headers(key.strip())
    headers.update(extra_headers)
    client = http_client.build_client(settings)
    try:
        response = await client.get(url, headers=headers, extensions=extensions)
    except httpx.TimeoutException:
        return {
            "status": "error",
            "models": [],
            "suggested": None,
            "message": "The provider did not answer in time. Try again.",
        }
    except httpx.HTTPError:
        return {
            "status": "error",
            "models": [],
            "suggested": None,
            "message": "The provider could not be reached from this server.",
        }
    finally:
        closer = getattr(client, "aclose", None)
        if closer is not None:
            await closer()

    status = response.status_code
    if status == 200:
        try:
            body = response.json()
        except ValueError:
            return {
                "status": "error",
                "models": [],
                "suggested": None,
                "message": "The provider sent a model list that could not be read.",
            }
        if kind == "image":
            models = _dedupe_models(adapter.parse_image_models(body))
            preferred = _image_default_models(adapter)
            noun = "image models"
        else:
            models = filter_chat_models(adapter.parse_models(body))
            preferred = adapter.spec.default_models
            noun = "chat models"
        return {
            "status": "ok",
            "models": models,
            "suggested": suggest_model(preferred, models),
            "message": (
                f"The provider listed {len(models)} {noun}."
                if models
                else f"The provider listed no {noun}."
            ),
        }
    if status in (401, 403):
        return {
            "status": "invalid",
            "models": [],
            "suggested": None,
            "message": "The provider rejected this key.",
        }
    if status == 404:
        return {
            "status": "error",
            "models": [],
            "suggested": None,
            "message": "The provider does not list models at this endpoint.",
        }
    if status == 429:
        return {
            "status": "error",
            "models": [],
            "suggested": None,
            "message": "The key works, but the provider is rate limiting requests right now.",
        }
    if status >= 500:
        return {
            "status": "error",
            "models": [],
            "suggested": None,
            "message": "The provider is having trouble right now. Try again later.",
        }
    return {
        "status": "error",
        "models": [],
        "suggested": None,
        "message": f"The provider answered with HTTP {status}.",
    }


async def summarize(
    settings: Settings,
    adapter: Adapter,
    *,
    key: str,
    model: str,
    messages: Sequence[Mapping[str, Any]],
    max_tokens: int,
    base_url: str | None = None,
) -> dict[str, Any]:
    """Ask the active model for a short summary of older messages."""
    if not key or not key.strip():
        raise UpstreamFailure("key_rejected", "No API key was sent with this request.")

    url, extra_headers, extensions = prepare_target(
        adapter, model=model, base_url=base_url, stream=False
    )
    headers = adapter.headers(key.strip())
    headers.update(extra_headers)
    payload = adapter.chat_payload(
        model,
        _messages_as_dicts(messages),
        SUMMARY_INSTRUCTION,
        0.2,
        max_tokens,
        stream=False,
    )
    client = http_client.build_client(settings)
    try:
        response = await client.post(url, headers=headers, json=payload, extensions=extensions)
        if response.status_code >= 300:
            raise classify_status(response.status_code, "", _retry_after(response))
    except UpstreamFailure:
        raise
    except httpx.HTTPError as exc:
        raise classify_exception(exc) from exc
    finally:
        closer = getattr(client, "aclose", None)
        if closer is not None:
            await closer()

    try:
        body = response.json()
    except ValueError as exc:
        raise UpstreamFailure("switch", "The provider sent a response that could not be read.") from exc
    if not isinstance(body, dict):
        raise UpstreamFailure("switch", "The provider sent a response that could not be read.")
    parsed = adapter.parse_completion(body)
    text = str(parsed.get("text", "")).strip()
    if not text:
        raise UpstreamFailure("switch", "The provider returned an empty summary.")
    usage = parsed.get("usage") or {}
    return {
        "summary": text[:4000],
        "input_tokens": usage.get("input_tokens"),
        "output_tokens": usage.get("output_tokens"),
    }


async def enhance(
    settings: Settings,
    adapter: Adapter,
    *,
    key: str,
    model: str,
    text: str,
    mode: str = "text",
    max_tokens: int = 1500,
    base_url: str | None = None,
) -> dict[str, Any]:
    """Rewrite one draft prompt with the active model.

    The draft is used once for the upstream call and then dropped. Nothing here
    writes it to a file, a log line or an error message.
    """
    if not key or not key.strip():
        raise UpstreamFailure("key_rejected", "No API key was sent with this request.")

    url, extra_headers, extensions = prepare_target(
        adapter, model=model, base_url=base_url, stream=False
    )
    headers = adapter.headers(key.strip())
    headers.update(extra_headers)
    payload = adapter.chat_payload(
        model,
        [{"role": "user", "content": text}],
        IMAGE_ENHANCE_INSTRUCTION if mode == "image" else ENHANCE_INSTRUCTION,
        0.3,
        max_tokens,
        stream=False,
    )
    client = http_client.build_client(settings)
    try:
        response = await client.post(url, headers=headers, json=payload, extensions=extensions)
        if response.status_code >= 300:
            raise classify_status(response.status_code, "", _retry_after(response))
    except UpstreamFailure:
        raise
    except httpx.HTTPError as exc:
        raise classify_exception(exc) from exc
    finally:
        closer = getattr(client, "aclose", None)
        if closer is not None:
            await closer()

    try:
        body = response.json()
    except ValueError as exc:
        raise UpstreamFailure(
            "switch", "The provider sent a response that could not be read."
        ) from exc
    if not isinstance(body, dict):
        raise UpstreamFailure("switch", "The provider sent a response that could not be read.")
    parsed = adapter.parse_completion(body)
    rewritten = str(parsed.get("text", "")).strip()
    if not rewritten:
        raise UpstreamFailure("switch", "The provider returned an empty prompt.")
    usage = parsed.get("usage") or {}
    return {
        "prompt": rewritten[:20_000],
        "input_tokens": usage.get("input_tokens"),
        "output_tokens": usage.get("output_tokens"),
    }
