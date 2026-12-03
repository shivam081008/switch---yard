"""Anthropic adapter."""

from __future__ import annotations

import json
from typing import Any, Mapping, Sequence

from .base import Adapter, ProviderSpec, UpstreamFailure, error_from_payload


class AnthropicAdapter(Adapter):
    spec = ProviderSpec(
        id="anthropic",
        name="Anthropic",
        base_url="https://api.anthropic.com/v1",
        key_page="https://console.anthropic.com/settings/keys",
        free_tier=False,
        default_models=("claude-sonnet-4-5", "claude-haiku-4-5"),
    )
    path = "/messages"

    def headers(self, key: str) -> dict[str, str]:
        return {
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }

    @staticmethod
    def _turn_messages(
        messages: Sequence[Mapping[str, str]],
    ) -> list[dict[str, str]]:
        turns: list[dict[str, str]] = []
        for message in messages:
            role = str(message.get("role", "user"))
            content = str(message.get("content", ""))
            if role == "system-note":
                continue
            mapped = "assistant" if role == "assistant" else "user"
            if turns and turns[-1]["role"] == mapped and mapped == "user" and role != "system":
                turns[-1]["content"] = f"{turns[-1]['content']}\n\n{content}"
                continue
            turns.append({"role": mapped, "content": content})
        return turns

    def chat_payload(
        self,
        model: str,
        messages: Sequence[Mapping[str, str]],
        system: str | None,
        temperature: float,
        max_tokens: int,
        stream: bool = True,
    ) -> dict[str, Any]:
        system_parts = [part for part in [(system or "").strip()] if part]
        for message in messages:
            if message.get("role") == "system" and str(message.get("content", "")).strip():
                system_parts.append(str(message.get("content")))
        payload: dict[str, Any] = {
            "model": model,
            "messages": self._turn_messages(messages),
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": stream,
        }
        if system_parts:
            payload["system"] = "\n\n".join(system_parts)
        return payload

    def test_payload(self, model: str) -> dict[str, Any]:
        return {
            "model": model,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 1,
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
        event_type = frame.get("type")
        events: list[dict[str, Any]] = []
        if event_type == "error":
            failure = error_from_payload(frame)
            if failure.kind == "switch" and str(frame.get("error", {})).find("overloaded") >= 0:
                raise UpstreamFailure("switch", "The provider is overloaded right now.")
            raise failure
        if event_type == "content_block_delta":
            delta = frame.get("delta")
            if isinstance(delta, dict) and delta.get("type") in {"text_delta", None}:
                chunk = delta.get("text")
                if isinstance(chunk, str) and chunk:
                    events.append({"type": "chunk", "text": chunk})
        elif event_type == "message_start":
            message = frame.get("message")
            usage = message.get("usage") if isinstance(message, dict) else None
            if isinstance(usage, dict):
                events.append(
                    {
                        "type": "usage",
                        "input_tokens": usage.get("input_tokens"),
                        "output_tokens": usage.get("output_tokens"),
                    }
                )
        elif event_type == "message_delta":
            usage = frame.get("usage")
            if isinstance(usage, dict):
                events.append(
                    {
                        "type": "usage",
                        "input_tokens": None,
                        "output_tokens": usage.get("output_tokens"),
                    }
                )
            delta = frame.get("delta")
            if isinstance(delta, dict) and delta.get("stop_reason"):
                events.append({"type": "done"})
        elif event_type == "message_stop":
            events.append({"type": "done"})
        return events

    def parse_completion(self, body: Mapping[str, Any]) -> dict[str, Any]:
        text = ""
        blocks = body.get("content")
        if isinstance(blocks, list):
            text = "".join(
                block.get("text", "")
                for block in blocks
                if isinstance(block, dict) and isinstance(block.get("text"), str)
            )
        usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
        return {
            "text": text,
            "usage": {
                "input_tokens": usage.get("input_tokens"),
                "output_tokens": usage.get("output_tokens"),
            },
        }
