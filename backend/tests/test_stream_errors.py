"""Streaming failure tests: status mapping, truncation and broken frames."""

from __future__ import annotations

import httpx
import pytest

from .conftest import json_payload
from .fakes import FakeResponse, anthropic_sse, google_sse, openai_sse, parse_sse_events

KEY = {"X-Provider-Key": "sk-test"}


def _events(client, payload=None, headers=KEY):
    response = client.post("/api/chat/stream", json=payload or json_payload(), headers=headers)
    return response, parse_sse_events(response.text)


def test_rate_limit_switches_and_reports_retry_after(client, upstream):
    upstream(
        FakeResponse(status_code=429, body=b'{"error":"rate limit"}', headers={"retry-after": "30"})
    )
    _, events = _events(client)
    assert events[-1]["event"] == "error"
    assert events[-1]["data"]["kind"] == "switch"
    assert events[-1]["data"]["retry_after_seconds"] == 30


def test_bad_key_is_key_rejected(client, upstream):
    upstream(FakeResponse(status_code=403, body=b"forbidden"))
    _, events = _events(client)
    assert events[-1]["data"]["kind"] == "key_rejected"


def test_server_error_switches(client, upstream):
    upstream(FakeResponse(status_code=502, body=b"bad gateway"))
    _, events = _events(client)
    assert events[-1]["data"]["kind"] == "switch"


def test_request_level_400_does_not_switch(client, upstream):
    upstream(FakeResponse(status_code=400, body=b'{"error":"content policy violation"}'))
    _, events = _events(client)
    assert events[-1]["data"]["kind"] == "content_policy"
    assert "declined" in events[-1]["data"]["message"].lower()


def test_quota_400_switches(client, upstream):
    upstream(FakeResponse(status_code=400, body=b'{"error":"insufficient quota for this project"}'))
    _, events = _events(client)
    assert events[-1]["data"]["kind"] == "switch"


def test_timeout_switches(client, upstream):
    upstream(post_error=httpx.ConnectTimeout("connect timeout"))
    _, events = _events(client)
    assert events[-1]["data"]["kind"] == "switch"


def test_stream_cut_off_keeps_partial_text(client, upstream):
    upstream(FakeResponse(chunks=openai_sse(["Partial answer"], done=False, finish=False)))
    response, events = _events(client)
    assert events[0] == {"event": "chunk", "data": {"text": "Partial answer"}}
    assert events[-1]["event"] == "error"
    assert events[-1]["data"]["kind"] == "switch"
    assert "finished" in events[-1]["data"]["message"].lower()


def test_stream_error_midway_keeps_partial_text(client, upstream):
    chunks = openai_sse(["First part"], done=False, finish=False)
    chunks.append(httpx.ReadError("connection reset"))
    upstream(FakeResponse(chunks=chunks))
    _, events = _events(client)
    assert events[0]["data"] == {"text": "First part"}
    assert events[-1]["event"] == "error"
    assert events[-1]["data"]["kind"] == "switch"


def test_malformed_frame_is_switchable(client, upstream):
    upstream(FakeResponse(chunks=["data: {oops\n\n"]))
    _, events = _events(client)
    assert events[-1]["event"] == "error"
    assert events[-1]["data"]["kind"] == "switch"


def test_usage_events_are_emitted_before_done(client, upstream):
    upstream(FakeResponse(chunks=openai_sse(["a"], usage={"prompt_tokens": 1, "completion_tokens": 1})))
    _, events = _events(client)
    names = [event["event"] for event in events]
    assert names == ["chunk", "usage", "done"]


def test_anthropic_stream_through_the_api(client, upstream):
    upstream(FakeResponse(chunks=anthropic_sse(["Alpha", " beta"])))
    _, events = _events(client, json_payload(provider="anthropic", model="claude-sonnet-4-5"))
    text = "".join(e["data"]["text"] for e in events if e["event"] == "chunk")
    assert text == "Alpha beta"
    assert events[-1]["event"] == "done"


def test_google_stream_through_the_api(client, upstream):
    upstream(FakeResponse(chunks=google_sse(["Gemini says hi"])))
    _, events = _events(client, json_payload(provider="google", model="gemini-2.0-flash"))
    assert events[0]["data"] == {"text": "Gemini says hi"}
    assert [e["event"] for e in events][-1] == "done"


def test_unknown_provider_is_rejected(client, upstream):
    upstream(FakeResponse(chunks=openai_sse(["x"])))
    response = client.post(
        "/api/chat/stream", json=json_payload(provider="mystery"), headers=KEY
    )
    assert response.status_code == 400


def test_missing_model_is_a_validation_error(client):
    response = client.post(
        "/api/chat/stream",
        json={"provider": "groq", "model": "", "messages": [{"role": "user", "content": "hi"}]},
        headers=KEY,
    )
    assert response.status_code == 422


@pytest.mark.parametrize("provider", ["openai", "anthropic", "google", "mistral", "xai", "cerebras"])
def test_each_provider_streams_through_the_api(client, upstream, provider):
    chunks = (
        anthropic_sse(["ok"])
        if provider == "anthropic"
        else google_sse(["ok"])
        if provider == "google"
        else openai_sse(["ok"])
    )
    upstream(FakeResponse(chunks=chunks))
    _, events = _events(client, json_payload(provider=provider, model="some-model"))
    assert events[-1]["event"] == "done"
    assert any(event["event"] == "chunk" for event in events)
