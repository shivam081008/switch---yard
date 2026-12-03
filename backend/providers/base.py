"""Common adapter interface, streaming helpers and upstream error classification.

Every provider adapter turns the normalized message list into a provider shaped
request and turns that provider's stream back into a small set of events:

    {"type": "chunk", "text": "..."}
    {"type": "usage", "input_tokens": 12, "output_tokens": 34}
    {"type": "done"}
"""

from __future__ import annotations

import json
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

CONTENT_POLICY_HINTS = (
    "content policy",
    "content_policy",
    "safety system",
    "safety filter",
    "moderation",
    "nsfw",
    "violates",
    "violation",
    "prohibited",
    "not allowed",
    "blocked",
)

QUOTA_HINTS = (
    "quota",
    "insufficient",
    "credit",
    "billing",
    "payment",
    "exhausted",
    "rate limit",
    "rate_limit",
    "too many requests",
    "overloaded",
    "capacity",
    "tokens per",
)


TEXT_CAPABILITY = "text"
IMAGE_CAPABILITY = "image"

IMAGE_MODEL_HINTS = ("image", "dall-e", "imagen", "flux")


def is_image_model_id(model_id: str) -> bool:
    """True for ids that name an image model, such as gpt-image-1 or imagen."""
    lowered = model_id.lower()
    return any(hint in lowered for hint in IMAGE_MODEL_HINTS)


@dataclass(frozen=True)
class ProviderSpec:
    id: str
    name: str
    base_url: str
    key_page: str
    free_tier: bool
    default_models: tuple[str, ...]
    requires_base_url: bool = False
    capabilities: tuple[str, ...] = (TEXT_CAPABILITY,)

    def public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "defaultModels": list(self.default_models),
            "freeTier": self.free_tier,
            "keyPage": self.key_page,
            "requiresBaseUrl": self.requires_base_url,
            "capabilities": list(self.capabilities),
        }


@dataclass(frozen=True)
class UsageWindow:
    """One normalised provider usage report from response headers."""

    limit: int
    remaining: int
    reset_at: int | None
    unit: str

    def public_dict(self) -> dict[str, Any]:
        return {
            "limit": self.limit,
            "remaining": self.remaining,
            "resetAt": self.reset_at,
            "unit": self.unit,
        }


"""Only these response headers may ever leave the backend.

Every other upstream header is dropped. The same names are read for text and
image calls, with tokens preferred over requests when both are present.
"""
USAGE_HEADER_GROUPS: tuple[tuple[str, tuple[tuple[str, str], ...]], ...] = (
    (
        "tokens",
        (
            ("x-ratelimit-limit-tokens", "limit"),
            ("x-ratelimit-remaining-tokens", "remaining"),
            ("x-ratelimit-reset-tokens", "reset"),
            ("anthropic-ratelimit-tokens-limit", "limit"),
            ("anthropic-ratelimit-tokens-remaining", "remaining"),
            ("anthropic-ratelimit-tokens-reset", "reset"),
        ),
    ),
    (
        "requests",
        (
            ("x-ratelimit-limit-requests", "limit"),
            ("x-ratelimit-remaining-requests", "remaining"),
            ("x-ratelimit-reset-requests", "reset"),
            ("anthropic-ratelimit-requests-limit", "limit"),
            ("anthropic-ratelimit-requests-remaining", "remaining"),
            ("anthropic-ratelimit-requests-reset", "reset"),
        ),
    ),
)


def _header_number(value: str | None) -> int | None:
    if value is None:
        return None
    text = str(value).strip().lower().replace(",", "")
    if not text:
        return None
    for suffix, scale in (("k", 1_000), ("m", 1_000_000)):
        if text.endswith(suffix):
            try:
                return int(float(text[: -len(suffix)]) * scale)
            except ValueError:
                return None
    try:
        return int(float(text))
    except ValueError:
        return None


def _reset_millis(value: str | None, now: int) -> int | None:
    """Read a reset hint in seconds, duration form or ISO date form."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        stamp = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return int(stamp.timestamp() * 1000)
    except ValueError:
        pass
    lowered = text.lower()
    if lowered.endswith("ms"):
        seconds = _header_number(lowered[:-2])
        return None if seconds is None else now + seconds
    total = 0
    found = False
    number = ""
    for character in lowered:
        if character.isdigit() or character == ".":
            number += character
            continue
        if character in {"h", "m", "s"} and number:
            amount = float(number)
            total += amount * {"h": 3600, "m": 60, "s": 1}[character]
            number = ""
            found = True
    if found and not number:
        return now + int(total * 1000)
    seconds = _header_number(lowered)
    return None if seconds is None else now + seconds * 1000


def usage_from_headers(
    headers: Mapping[str, str], now: int | None = None
) -> UsageWindow | None:
    """Return the first complete limit window, or None.

    Only the fields in USAGE_HEADER_GROUPS are read. Nothing else from the
    upstream response is inspected, stored or forwarded.
    """
    stamp = int(now if now is not None else datetime.now(timezone.utc).timestamp() * 1000)
    lowered = {str(key).lower(): value for key, value in headers.items()}
    for unit, fields in USAGE_HEADER_GROUPS:
        values: dict[str, str] = {}
        for name, field in fields:
            if name in lowered and field not in values:
                values[field] = lowered[name]
        limit = _header_number(values.get("limit"))
        remaining = _header_number(values.get("remaining"))
        if limit is None or remaining is None or limit <= 0:
            continue
        return UsageWindow(
            limit=limit,
            remaining=max(0, min(limit, remaining)),
            reset_at=_reset_millis(values.get("reset"), stamp),
            unit=unit,
        )
    return None


class UpstreamFailure(Exception):
    """A provider call failed with a classified reason."""

    def __init__(
        self,
        kind: str,
        message: str,
        status: int | None = None,
        retry_after_seconds: int | None = None,
    ) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message
        self.status = status
        self.retry_after_seconds = retry_after_seconds

    def to_event(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"kind": self.kind, "message": self.message}
        if self.retry_after_seconds is not None:
            payload["retry_after_seconds"] = self.retry_after_seconds
        return payload


def _hint_in(body: str) -> bool:
    lowered = body.lower()
    return any(hint in lowered for hint in QUOTA_HINTS)


def _content_policy_refusal(body: str) -> bool:
    lowered = body.lower()
    return any(hint in lowered for hint in CONTENT_POLICY_HINTS)


def content_policy_failure(status: int | None = None) -> UpstreamFailure:
    return UpstreamFailure(
        "content_policy",
        "The provider declined this prompt under its content policy. "
        "Change the prompt and try again.",
        status=status,
    )


def classify_status(
    status: int,
    body: str = "",
    retry_after_seconds: int | None = None,
) -> UpstreamFailure:
    """Map an upstream HTTP failure onto the app error kinds.

    A content policy refusal is its own kind: it is not a provider problem, so
    nothing is retried and no model is switched automatically.
    """
    if status in (400, 422) and _content_policy_refusal(body):
        return content_policy_failure(status)
    if status in (401, 403):
        return UpstreamFailure(
            "key_rejected",
            "The provider rejected the API key.",
            status=status,
        )
    if status in (402, 429):
        return UpstreamFailure(
            "switch",
            "The provider reported a rate limit or a used up quota.",
            status=status,
            retry_after_seconds=retry_after_seconds,
        )
    if status >= 500:
        return UpstreamFailure(
            "switch",
            "The provider is temporarily unavailable.",
            status=status,
            retry_after_seconds=retry_after_seconds,
        )
    if status == 400 and _hint_in(body):
        return UpstreamFailure(
            "switch",
            "The provider reported a quota or capacity problem.",
            status=status,
        )
    if status in (301, 302, 303, 307, 308):
        return UpstreamFailure(
            "request_error",
            "The endpoint tried to redirect the request, which Switchyard does not follow.",
            status=status,
        )
    if status == 400:
        return UpstreamFailure(
            "request_error",
            "The provider refused this request. The content may be blocked or malformed.",
            status=status,
        )
    if status in (404, 405, 422):
        return UpstreamFailure(
            "request_error",
            "The provider did not accept this model or endpoint.",
            status=status,
        )
    return UpstreamFailure(
        "request_error",
        "The provider returned an unexpected response.",
        status=status,
    )


def classify_exception(exc: BaseException) -> UpstreamFailure:
    """Map a transport level exception onto a switchable failure."""
    name = type(exc).__name__
    if "Timeout" in name:
        return UpstreamFailure(
            "switch", "The provider did not answer in time.", retry_after_seconds=0
        )
    if "Connect" in name or "Network" in name or "Protocol" in name:
        return UpstreamFailure("switch", "The provider could not be reached.")
    return UpstreamFailure("switch", "The connection to the provider failed.")


def error_from_payload(payload: Mapping[str, Any]) -> UpstreamFailure:
    """Read an error object returned inside a streamed frame."""
    error = payload.get("error")
    text = ""
    code = ""
    if isinstance(error, Mapping):
        text = str(error.get("message") or "")
        code = str(error.get("type") or error.get("code") or "")
    elif isinstance(error, str):
        text = error
    combined = f"{code} {text}".lower()
    if "auth" in combined or "invalid api key" in combined or "permission" in combined:
        return UpstreamFailure("key_rejected", "The provider rejected the API key.")
    return UpstreamFailure(
        "switch", "The provider reported an error while streaming.", status=None
    )


class SseBuffer:
    """Split a byte stream into server sent event payloads."""

    def __init__(self) -> None:
        self._buffer = ""

    def feed(self, chunk: str) -> list[str]:
        self._buffer += chunk.replace("\r\n", "\n").replace("\r", "\n")
        payloads: list[str] = []
        while "\n\n" in self._buffer:
            block, self._buffer = self._buffer.split("\n\n", 1)
            payload = self._block_payload(block)
            if payload is not None:
                payloads.append(payload)
        return payloads

    def flush(self) -> list[str]:
        block, self._buffer = self._buffer, ""
        payload = self._block_payload(block)
        return [] if payload is None else [payload]

    @staticmethod
    def _block_payload(block: str) -> str | None:
        lines = []
        for line in block.split("\n"):
            if line.startswith("data:"):
                lines.append(line[5:].lstrip(" "))
            elif line.startswith(":") or not line.strip():
                continue
        if not lines:
            return None
        return "\n".join(lines)


def _openai_messages(
    messages: Sequence[Mapping[str, str]], system: str | None
) -> list[dict[str, str]]:
    converted: list[dict[str, str]] = []
    if system:
        converted.append({"role": "system", "content": system})
    for message in messages:
        role = str(message.get("role", "user"))
        content = str(message.get("content", ""))
        if role == "system-note":
            continue
        if role not in {"user", "assistant", "system"}:
            role = "user"
        converted.append({"role": role, "content": content})
    return converted


class Adapter(ABC):
    """One provider integration."""

    spec: ProviderSpec
    path = ""
    extra_headers: Mapping[str, str] = {}

    def endpoint(self, model: str, base_url: str | None = None, stream: bool = True) -> str:
        base = (base_url or self.spec.base_url).rstrip("/")
        return f"{base}{self.path}"

    @abstractmethod
    def headers(self, key: str) -> dict[str, str]:
        """Build request headers. The key is used once and never stored."""

    @abstractmethod
    def chat_payload(
        self,
        model: str,
        messages: Sequence[Mapping[str, str]],
        system: str | None,
        temperature: float,
        max_tokens: int,
        stream: bool = True,
    ) -> dict[str, Any]:
        """Build the upstream request body."""

    @abstractmethod
    def test_payload(self, model: str) -> dict[str, Any]:
        """Build the smallest possible request body for a key check."""

    @abstractmethod
    def parse_stream_payload(self, payload: str) -> list[dict[str, Any]]:
        """Convert one SSE data frame into normalized events."""

    @abstractmethod
    def parse_completion(self, body: Mapping[str, Any]) -> dict[str, Any]:
        """Read text and usage from a non streaming completion response."""

    def test_url(self, model: str, base_url: str | None = None) -> str:
        return self.endpoint(model, base_url, stream=False)

    def models_url(self, base_url: str | None = None) -> str:
        """Address of the provider's model list. Every built in provider has one."""
        base = (base_url or self.spec.base_url).rstrip("/")
        return f"{base}/models"

    def parse_models(self, body: Mapping[str, Any]) -> list[str]:
        """Read model ids from a list response in the OpenAI shape."""
        ids: list[str] = []
        if not isinstance(body, Mapping):
            return ids
        data = body.get("data")
        if not isinstance(data, list):
            return ids
        for item in data:
            if isinstance(item, Mapping):
                model_id = item.get("id")
                if isinstance(model_id, str) and model_id.strip():
                    ids.append(model_id.strip())
        return ids

    def parse_image_models(self, body: Mapping[str, Any]) -> list[str]:
        """Read image model ids from a list response, in list order."""
        return [
            model_id for model_id in self.parse_models(body) if is_image_model_id(model_id)
        ]


class OpenAICompatibleAdapter(Adapter):
    """Adapter for providers that speak the OpenAI chat completions shape."""

    path = "/chat/completions"

    def headers(self, key: str) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }
        headers.update(self.extra_headers)
        return headers

    def chat_payload(
        self,
        model: str,
        messages: Sequence[Mapping[str, str]],
        system: str | None,
        temperature: float,
        max_tokens: int,
        stream: bool = True,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": model,
            "messages": _openai_messages(messages, system),
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": stream,
        }
        if stream:
            payload["stream_options"] = {"include_usage": True}
        return payload

    def test_payload(self, model: str) -> dict[str, Any]:
        return {
            "model": model,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 1,
            "stream": False,
        }

    def parse_stream_payload(self, payload: str) -> list[dict[str, Any]]:
        text = payload.strip()
        if not text:
            return []
        if text == "[DONE]":
            return [{"type": "done"}]
        try:
            frame = json.loads(text)
        except json.JSONDecodeError as exc:
            raise UpstreamFailure(
                "switch", "The provider sent a stream frame that could not be read."
            ) from exc
        if not isinstance(frame, dict):
            raise UpstreamFailure(
                "switch", "The provider sent a stream frame that could not be read."
            )
        if frame.get("error"):
            raise error_from_payload(frame)

        events: list[dict[str, Any]] = []
        choices = frame.get("choices")
        if isinstance(choices, list) and choices:
            choice = choices[0] if isinstance(choices[0], dict) else {}
            delta = choice.get("delta")
            if isinstance(delta, dict):
                content = delta.get("content")
                if isinstance(content, str) and content:
                    events.append({"type": "chunk", "text": content})
            elif isinstance(choice.get("text"), str) and choice["text"]:
                events.append({"type": "chunk", "text": choice["text"]})
            if choice.get("finish_reason"):
                events.append({"type": "done"})

        usage = frame.get("usage")
        if isinstance(usage, dict):
            events.append(
                {
                    "type": "usage",
                    "input_tokens": usage.get("prompt_tokens"),
                    "output_tokens": usage.get("completion_tokens"),
                }
            )
        return events

    def parse_completion(self, body: Mapping[str, Any]) -> dict[str, Any]:
        text = ""
        choices = body.get("choices")
        if isinstance(choices, list) and choices and isinstance(choices[0], dict):
            message = choices[0].get("message")
            if isinstance(message, dict):
                content = message.get("content")
                if isinstance(content, str):
                    text = content
                elif isinstance(content, list):
                    parts = [
                        part.get("text", "")
                        for part in content
                        if isinstance(part, dict) and isinstance(part.get("text"), str)
                    ]
                    text = "".join(parts)
        usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
        return {
            "text": text,
            "usage": {
                "input_tokens": usage.get("prompt_tokens"),
                "output_tokens": usage.get("completion_tokens"),
            },
        }
