"""Google Gemini adapter."""

from __future__ import annotations

import json
from typing import Any, Mapping, Sequence
from urllib.parse import quote

from .base import Adapter, ProviderSpec, UpstreamFailure, error_from_payload, is_image_model_id


class GoogleAdapter(Adapter):
    spec = ProviderSpec(
        id="google",
        name="Google Gemini",
        base_url="https://generativelanguage.googleapis.com/v1beta",
        key_page="https://aistudio.google.com/app/apikey",
        free_tier=True,
        default_models=("gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-pro"),
        capabilities=("text", "image"),
    )

    def endpoint(self, model: str, base_url: str | None = None, stream: bool = True) -> str:
        base = (base_url or self.spec.base_url).rstrip("/")
        action = "streamGenerateContent?alt=sse" if stream else "generateContent"
        return f"{base}/models/{quote(model, safe='')}:{action}"

    def headers(self, key: str) -> dict[str, str]:
        return {
            "x-goog-api-key": key,
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }

    def parse_models(self, body: Mapping[str, Any]) -> list[str]:
        """Read model ids from the Gemini list response, chat models only."""
        ids: list[str] = []
        if not isinstance(body, Mapping):
            return ids
        models = body.get("models")
        if not isinstance(models, list):
            return ids
        for item in models:
            if not isinstance(item, Mapping):
                continue
            name = item.get("name")
            if not isinstance(name, str):
                continue
            methods = item.get("supportedGenerationMethods")
            if isinstance(methods, list) and methods and "generateContent" not in methods:
                continue
            model_id = name.removeprefix("models/").strip()
            if model_id:
                ids.append(model_id)
        return ids

    def parse_image_models(self, body: Mapping[str, Any]) -> list[str]:
        """Read image model ids from the Gemini list response."""
        ids: list[str] = []
        if not isinstance(body, Mapping):
            return ids
        models = body.get("models")
        if not isinstance(models, list):
            return ids
        for item in models:
            if not isinstance(item, Mapping):
                continue
            name = item.get("name")
            if not isinstance(name, str):
                continue
            methods = item.get("supportedGenerationMethods")
            if (
                isinstance(methods, list)
                and methods
                and "generateImages" not in methods
                and not is_image_model_id(name)
            ):
                continue
            model_id = name.removeprefix("models/").strip()
            if model_id:
                ids.append(model_id)
        return ids

    @staticmethod
    def _contents(
        messages: Sequence[Mapping[str, str]],
    ) -> list[dict[str, Any]]:
        contents: list[dict[str, Any]] = []
        for message in messages:
            role = str(message.get("role", "user"))
            if role == "system-note":
                continue
            content = str(message.get("content", ""))
            mapped = "model" if role == "assistant" else "user"
            if contents and contents[-1]["role"] == mapped:
                contents[-1]["parts"].append({"text": content})
                continue
            contents.append({"role": mapped, "parts": [{"text": content}]})
        return contents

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
            "contents": self._contents(messages),
            "generationConfig": {
                "temperature": temperature,
                "maxOutputTokens": max_tokens,
            },
        }
        system_text = (system or "").strip()
        extra_system = [
            str(message.get("content"))
            for message in messages
            if message.get("role") == "system" and str(message.get("content", "")).strip()
        ]
        if extra_system:
            system_text = "\n\n".join([part for part in [system_text] if part] + extra_system)
        if system_text:
            payload["systemInstruction"] = {"parts": [{"text": system_text}]}
        return payload

    def test_payload(self, model: str) -> dict[str, Any]:
        return {
            "contents": [{"role": "user", "parts": [{"text": "ping"}]}],
            "generationConfig": {"maxOutputTokens": 1},
        }

    def parse_stream_payload(self, payload: str) -> list[dict[str, Any]]:
        text = payload.strip()
        if not text:
            return []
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
        candidates = frame.get("candidates")
        if isinstance(candidates, list) and candidates:
            candidate = candidates[0] if isinstance(candidates[0], dict) else {}
            content = candidate.get("content")
            parts = content.get("parts") if isinstance(content, dict) else None
            if isinstance(parts, list):
                for part in parts:
                    if isinstance(part, dict) and isinstance(part.get("text"), str):
                        if part["text"]:
                            events.append({"type": "chunk", "text": part["text"]})
            if candidate.get("finishReason"):
                events.append({"type": "done"})
        usage = frame.get("usageMetadata")
        if isinstance(usage, dict):
            events.append(
                {
                    "type": "usage",
                    "input_tokens": usage.get("promptTokenCount"),
                    "output_tokens": usage.get("candidatesTokenCount"),
                }
            )
        return events

    def parse_completion(self, body: Mapping[str, Any]) -> dict[str, Any]:
        text = ""
        candidates = body.get("candidates")
        if isinstance(candidates, list) and candidates and isinstance(candidates[0], dict):
            content = candidates[0].get("content")
            parts = content.get("parts") if isinstance(content, dict) else None
            if isinstance(parts, list):
                text = "".join(
                    part.get("text", "")
                    for part in parts
                    if isinstance(part, dict) and isinstance(part.get("text"), str)
                )
        usage = body.get("usageMetadata") if isinstance(body.get("usageMetadata"), dict) else {}
        return {
            "text": text,
            "usage": {
                "input_tokens": usage.get("promptTokenCount"),
                "output_tokens": usage.get("candidatesTokenCount"),
            },
        }
