"""Endpoint contract tests: health, providers, pages, key test, streaming, summarize."""

from __future__ import annotations

from .fakes import FakeResponse, openai_sse, parse_sse_events
from .conftest import json_payload

PAGES = [
    "/",
    "/index.html",
    "/chats",
    "/images",
    "/settings",
    "/how-it-works",
    "/help",
    "/privacy",
    "/terms",
]


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_providers_endpoint(client):
    response = client.get("/api/providers")
    assert response.status_code == 200
    data = response.json()["providers"]
    ids = {item["id"] for item in data}
    assert {"openai", "anthropic", "google", "mistral", "groq", "openrouter", "deepseek", "xai", "cerebras", "custom"} == ids
    for item in data:
        assert item["keyPage"].startswith("https://")
        assert isinstance(item["freeTier"], bool)
        assert item["defaultModels"]


def test_every_page_is_served(client, settings):
    for path in PAGES:
        response = client.get(path)
        assert response.status_code == 200, path
        assert response.headers["content-type"].startswith("text/html"), path
        body = response.text
        assert body.lstrip().startswith("<!doctype html>"), path
        assert f"?v={settings.asset_version}" in body, path
        assert "ASSET_VERSION" not in body, path


def test_unknown_page_returns_404_document(client):
    response = client.get("/no-such-page")
    assert response.status_code == 404
    assert response.headers["content-type"].startswith("text/html")


def test_stream_events_and_upstream_request_shape(client, upstream):
    fake = upstream(
        FakeResponse(
            chunks=openai_sse(["Hello", " there"], usage={"prompt_tokens": 9, "completion_tokens": 4})
        )
    )
    response = client.post(
        "/api/chat/stream",
        json=json_payload(system="Be concise.", temperature=0.2, max_tokens=64),
        headers={"X-Provider-Key": "sk-live-abc"},
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = parse_sse_events(response.text)
    assert [event["event"] for event in events] == ["chunk", "chunk", "usage", "done"]
    assert events[0]["data"] == {"text": "Hello"}
    assert events[2]["data"] == {"input_tokens": 9, "output_tokens": 4}

    call = fake.calls[0]
    assert call["method"] == "POST"
    assert call["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert call["headers"]["Authorization"] == "Bearer sk-live-abc"
    assert call["json"]["messages"] == [
        {"role": "system", "content": "Be concise."},
        {"role": "user", "content": "Hello there"},
    ]
    assert call["json"]["temperature"] == 0.2
    assert call["json"]["max_tokens"] == 64
    assert fake.closed is True


def test_stream_without_key_never_calls_upstream(client, upstream):
    fake = upstream(FakeResponse(chunks=openai_sse(["no"])))
    response = client.post("/api/chat/stream", json=json_payload())
    events = parse_sse_events(response.text)
    assert events[0]["event"] == "error"
    assert events[0]["data"]["kind"] == "key_rejected"
    assert fake.calls == []


def test_test_key_valid(client, upstream):
    fake = upstream(FakeResponse(status_code=200, json_body={"choices": [{"message": {"content": "pong"}}]}))
    response = client.post(
        "/api/test-key",
        json={"provider": "openai", "model": "gpt-4.1-mini"},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.json()["status"] == "valid"
    assert fake.calls[0]["url"] == "https://api.openai.com/v1/chat/completions"
    assert fake.calls[0]["json"]["max_tokens"] == 1


def test_test_key_invalid(client, upstream):
    upstream(FakeResponse(status_code=401, body=b'{"error":"invalid key"}'))
    response = client.post(
        "/api/test-key",
        json={"provider": "groq", "model": "llama-3.3-70b-versatile"},
        headers={"X-Provider-Key": "sk-wrong"},
    )
    assert response.json() == {
        "status": "invalid",
        "message": "The provider rejected this key.",
    }


def test_test_key_rate_limited(client, upstream):
    upstream(FakeResponse(status_code=429, body=b"slow down"))
    response = client.post(
        "/api/test-key",
        json={"provider": "google", "model": "gemini-2.0-flash"},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.json()["status"] == "rate_limited"


def test_test_key_server_error_is_reported_as_error(client, upstream):
    upstream(FakeResponse(status_code=503, body=b"maintenance"))
    response = client.post(
        "/api/test-key",
        json={"provider": "mistral", "model": "mistral-small-latest"},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.json()["status"] == "error"


def test_test_key_without_key_does_not_call_upstream(client, upstream):
    fake = upstream(FakeResponse(status_code=200))
    response = client.post(
        "/api/test-key",
        json={"provider": "mistral", "model": "mistral-small-latest"},
    )
    assert response.json()["status"] == "invalid"
    assert fake.calls == []


def test_test_key_unknown_provider(client):
    response = client.post(
        "/api/test-key",
        json={"provider": "nope", "model": "m"},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.json()["status"] == "error"


def test_summarize_returns_short_summary(client, upstream):
    fake = upstream(
        FakeResponse(
            status_code=200,
            json_body={
                "choices": [{"message": {"content": "The user asked about trains."}}],
                "usage": {"prompt_tokens": 100, "completion_tokens": 12},
            },
        )
    )
    response = client.post(
        "/api/summarize",
        json={
            "provider": "groq",
            "model": "llama-3.3-70b-versatile",
            "messages": [{"role": "user", "content": "x" * 50}],
        },
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 200
    assert response.json() == {"summary": "The user asked about trains."}
    assert fake.calls[0]["json"]["stream"] is False
    assert "Summarize the conversation" in fake.calls[0]["json"]["messages"][0]["content"]


def test_summarize_error_is_generic(client, upstream):
    upstream(FakeResponse(status_code=429, body=b"quota"))
    response = client.post(
        "/api/summarize",
        json={
            "provider": "groq",
            "model": "llama-3.3-70b-versatile",
            "messages": [{"role": "user", "content": "hello"}],
        },
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 502
    assert response.json()["error"] == "summary_failed"


def test_summarize_without_key(client):
    response = client.post(
        "/api/summarize",
        json={
            "provider": "groq",
            "model": "m",
            "messages": [{"role": "user", "content": "hello"}],
        },
    )
    assert response.status_code == 400
    assert response.json()["error"] == "summary_failed"


def test_favicon_is_served(client):
    response = client.get("/favicon.ico")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"


def test_head_request_on_page(client):
    response = client.head("/")
    assert response.status_code == 200
