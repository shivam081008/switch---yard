"""Adapter level tests: request shapes, stream parsing, usage and error mapping."""

from __future__ import annotations

import json

import pytest

from backend.providers.anthropic import AnthropicAdapter
from backend.providers.base import OpenAICompatibleAdapter, SseBuffer, UpstreamFailure
from backend.providers.custom import CustomAdapter
from backend.providers.google import GoogleAdapter
from backend.providers.openai import OpenAIAdapter
from backend.providers.registry import ADAPTERS, provider_list

EXPECTED_IDS = {
    "anthropic",
    "cerebras",
    "custom",
    "deepseek",
    "google",
    "groq",
    "mistral",
    "openai",
    "openrouter",
    "xai",
}


def test_registry_contains_every_required_provider():
    assert EXPECTED_IDS <= set(ADAPTERS)


def test_provider_list_is_public_metadata_only():
    items = provider_list()
    assert len(items) == len(ADAPTERS)
    for item in items:
        assert set(item) == {
            "id",
            "name",
            "defaultModels",
            "freeTier",
            "keyPage",
            "requiresBaseUrl",
            "capabilities",
        }
        assert "text" in item["capabilities"]
        assert item["keyPage"].startswith("https://")
        assert isinstance(item["freeTier"], bool)
        assert item["defaultModels"]


def test_free_tier_labels_are_marked():
    free = {item["id"] for item in provider_list() if item["freeTier"]}
    assert {"google", "groq", "openrouter", "mistral", "cerebras"} <= free
    assert "anthropic" not in free
    assert "openai" not in free


def test_every_endpoint_is_https_and_uses_the_fixed_host():
    for provider_id, adapter in ADAPTERS.items():
        if provider_id == "custom":
            continue
        url = adapter.endpoint("a-model")
        assert url.startswith("https://"), provider_id
        assert adapter.spec.base_url.split("//")[1].split("/")[0] in url


def test_openai_payload_puts_system_first_and_skips_system_notes():
    adapter = OpenAIAdapter()
    payload = adapter.chat_payload(
        "gpt-4.1-mini",
        [
            {"role": "user", "content": "hi"},
            {"role": "system-note", "content": "switched models"},
            {"role": "assistant", "content": "hello"},
        ],
        "Be brief.",
        0.3,
        128,
    )
    assert payload["model"] == "gpt-4.1-mini"
    assert payload["messages"] == [
        {"role": "system", "content": "Be brief."},
        {"role": "user", "content": "hi"},
        {"role": "assistant", "content": "hello"},
    ]
    assert payload["max_tokens"] == 128
    assert payload["temperature"] == 0.3
    assert payload["stream"] is True
    assert payload["stream_options"] == {"include_usage": True}


def test_openai_headers_carry_the_key_once():
    headers = OpenAIAdapter().headers("sk-example")
    assert headers["Authorization"] == "Bearer sk-example"
    assert headers["Accept"] == "text/event-stream"


def test_openai_stream_chunks_and_usage():
    adapter = OpenAIAdapter()
    frames = [
        {"choices": [{"delta": {"content": "Hel"}, "finish_reason": None}]},
        {"choices": [{"delta": {"content": "lo"}, "finish_reason": None}]},
        {"choices": [{"delta": {}, "finish_reason": "stop"}]},
        {"choices": [], "usage": {"prompt_tokens": 12, "completion_tokens": 3}},
    ]
    events = []
    for frame in frames:
        events.extend(adapter.parse_stream_payload(json.dumps(frame)))
    text = "".join(e["text"] for e in events if e["type"] == "chunk")
    assert text == "Hello"
    assert {"type": "done"} in events
    usage = [e for e in events if e["type"] == "usage"][0]
    assert usage["input_tokens"] == 12
    assert usage["output_tokens"] == 3


def test_openai_done_marker():
    assert OpenAIAdapter().parse_stream_payload("[DONE]") == [{"type": "done"}]


def test_openai_malformed_frame_is_switchable():
    adapter = OpenAIAdapter()
    with pytest.raises(UpstreamFailure) as info:
        adapter.parse_stream_payload("{not json")
    assert info.value.kind == "switch"


def test_openai_error_frame_reports_key_problem():
    adapter = OpenAIAdapter()
    payload = json.dumps({"error": {"message": "Invalid API key provided"}})
    with pytest.raises(UpstreamFailure) as info:
        adapter.parse_stream_payload(payload)
    assert info.value.kind == "key_rejected"


def test_openai_completion_text_and_usage():
    adapter = OpenAIAdapter()
    parsed = adapter.parse_completion(
        {
            "choices": [{"message": {"content": "pong"}}],
            "usage": {"prompt_tokens": 2, "completion_tokens": 1},
        }
    )
    assert parsed["text"] == "pong"
    assert parsed["usage"] == {"input_tokens": 2, "output_tokens": 1}


def test_anthropic_payload_uses_top_level_system():
    adapter = AnthropicAdapter()
    payload = adapter.chat_payload(
        "claude-sonnet-4-5",
        [
            {"role": "user", "content": "one"},
            {"role": "assistant", "content": "two"},
            {"role": "user", "content": "three"},
        ],
        "Answer in one sentence.",
        0.5,
        64,
    )
    assert payload["system"] == "Answer in one sentence."
    assert payload["messages"] == [
        {"role": "user", "content": "one"},
        {"role": "assistant", "content": "two"},
        {"role": "user", "content": "three"},
    ]
    assert payload["max_tokens"] == 64
    assert adapter.headers("k")["anthropic-version"] == "2023-06-01"
    assert adapter.headers("k")["x-api-key"] == "k"


def test_anthropic_stream_text_and_usage():
    adapter = AnthropicAdapter()
    frames = [
        {
            "type": "message_start",
            "message": {"usage": {"input_tokens": 9, "output_tokens": 0}},
        },
        {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hey"}},
        {
            "type": "message_delta",
            "delta": {"stop_reason": "end_turn"},
            "usage": {"output_tokens": 4},
        },
        {"type": "message_stop"},
    ]
    events = []
    for frame in frames:
        events.extend(adapter.parse_stream_payload(json.dumps(frame)))
    assert "".join(e["text"] for e in events if e["type"] == "chunk") == "Hey"
    assert sum(1 for e in events if e["type"] == "done") == 2
    usages = [e for e in events if e["type"] == "usage"]
    assert usages[0]["input_tokens"] == 9
    assert usages[1]["output_tokens"] == 4


def test_anthropic_error_frame_marks_key_rejected():
    adapter = AnthropicAdapter()
    frame = {
        "type": "error",
        "error": {"type": "authentication_error", "message": "invalid x-api-key"},
    }
    with pytest.raises(UpstreamFailure) as info:
        adapter.parse_stream_payload(json.dumps(frame))
    assert info.value.kind == "key_rejected"


def test_anthropic_completion_parse():
    parsed = AnthropicAdapter().parse_completion(
        {
            "content": [{"type": "text", "text": "short"}],
            "usage": {"input_tokens": 4, "output_tokens": 2},
        }
    )
    assert parsed["text"] == "short"
    assert parsed["usage"] == {"input_tokens": 4, "output_tokens": 2}


def test_google_endpoint_streaming_and_model_encoding():
    adapter = GoogleAdapter()
    url = adapter.endpoint("gemini-2.0-flash", None, stream=True)
    assert url.endswith(":streamGenerateContent?alt=sse")
    assert "models/gemini-2.0-flash" in url
    assert adapter.endpoint("a/b", None, stream=False).endswith(":generateContent")
    assert adapter.headers("k")["x-goog-api-key"] == "k"


def test_google_payload_maps_roles_and_system():
    adapter = GoogleAdapter()
    payload = adapter.chat_payload(
        "gemini-2.0-flash",
        [
            {"role": "user", "content": "question"},
            {"role": "assistant", "content": "reply"},
            {"role": "system-note", "content": "note"},
        ],
        "Keep it short.",
        0.2,
        32,
    )
    assert payload["contents"] == [
        {"role": "user", "parts": [{"text": "question"}]},
        {"role": "model", "parts": [{"text": "reply"}]},
    ]
    assert payload["systemInstruction"] == {"parts": [{"text": "Keep it short."}]}
    assert payload["generationConfig"]["maxOutputTokens"] == 32


def test_google_stream_parse():
    adapter = GoogleAdapter()
    first = {
        "candidates": [{"content": {"parts": [{"text": "Part "}]}}],
    }
    final = {
        "candidates": [{"content": {"parts": []}, "finishReason": "STOP"}],
        "usageMetadata": {"promptTokenCount": 3, "candidatesTokenCount": 8},
    }
    events = adapter.parse_stream_payload(json.dumps(first))
    events += adapter.parse_stream_payload(json.dumps(final))
    assert events[0] == {"type": "chunk", "text": "Part "}
    assert {"type": "done"} in events
    usage = [e for e in events if e["type"] == "usage"][0]
    assert usage["input_tokens"] == 3
    assert usage["output_tokens"] == 8


def test_google_completion_parse():
    parsed = GoogleAdapter().parse_completion(
        {
            "candidates": [{"content": {"parts": [{"text": "ok"}]}}],
            "usageMetadata": {"promptTokenCount": 1, "candidatesTokenCount": 2},
        }
    )
    assert parsed["text"] == "ok"
    assert parsed["usage"] == {"input_tokens": 1, "output_tokens": 2}


def test_custom_adapter_requires_base_url():
    adapter = CustomAdapter()
    with pytest.raises(ValueError):
        adapter.endpoint("m", None)
    assert adapter.endpoint("m", "https://gateway.example.com/v1").endswith(
        "/chat/completions"
    )
    assert (
        adapter.endpoint("m", "https://gateway.example.com/v1/chat/completions")
        == "https://gateway.example.com/v1/chat/completions"
    )


def test_sse_buffer_handles_split_and_crlf_frames():
    buffer = SseBuffer()
    produced = buffer.feed('data: {"choices":[{"delta":{"content":"a')
    assert produced == []
    produced = buffer.feed('"}}]}\r\n\r\n')
    assert produced == ['{"choices":[{"delta":{"content":"a"}}]}']

    buffer = SseBuffer()
    assert buffer.feed("data: [DONE]\n\n") == ["[DONE]"]
    assert buffer.feed(": keep-alive\n\n") == []


def test_string_content_adapters_share_the_payload_contract():
    adapter = OpenAICompatibleAdapter()
    payload = adapter.chat_payload(
        "m", [{"role": "user", "content": "x"}], None, 0.0, 8, stream=False
    )
    assert "stream_options" not in payload
    assert payload["stream"] is False
