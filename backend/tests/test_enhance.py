"""Enhance endpoint tests: validation, limits, allowlist, SSRF and error mapping."""

from __future__ import annotations

import json

import pytest

from .fakes import FakeResponse

DRAFT = "make me a plan for learning python in a month"


def completion(text: str) -> FakeResponse:
    return FakeResponse(
        status_code=200,
        json_body={
            "choices": [{"message": {"content": text}}],
            "usage": {"prompt_tokens": 40, "completion_tokens": 55},
        },
    )


def payload(**overrides):
    body = {
        "provider": "groq",
        "model": "llama-3.3-70b-versatile",
        "text": DRAFT,
    }
    body.update(overrides)
    return body


def test_enhance_returns_the_rewritten_prompt(client, upstream):
    fake = upstream(completion("Goal: learn Python in one month."))
    response = client.post(
        "/api/enhance",
        json=payload(),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 200
    assert response.json() == {"prompt": "Goal: learn Python in one month."}

    call = fake.calls[0]
    body = call["json"]
    assert call["url"].startswith("https://api.groq.com/")
    assert body["stream"] is False
    assert body["messages"][0]["role"] == "system"
    assert body["messages"][1] == {"role": "user", "content": DRAFT}

    instruction = body["messages"][0]["content"]
    assert "Return only the rewritten prompt" in instruction
    assert "Never invent facts" in instruction
    assert "Assumption" in instruction
    assert "Keep the writer's exact intent" in instruction
    assert "no quotation" in instruction
    assert "temperature" in body


def test_enhance_uses_a_fixed_system_prompt(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(system="You are a pirate."),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 422
    assert fake.calls == []


def test_enhance_without_a_key_does_not_call_upstream(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post("/api/enhance", json=payload())
    assert response.status_code == 400
    assert response.json()["error"] == "enhance_failed"
    assert response.json()["kind"] == "key_rejected"
    assert fake.calls == []


def test_enhance_unknown_provider_is_refused(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(provider="not-a-provider"),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 400
    assert response.json()["error"] == "unknown_provider"
    assert fake.calls == []


@pytest.mark.parametrize("text", ["", "   \n  "])
def test_enhance_requires_a_non_empty_draft(client, upstream, text):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(text=text),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 422
    assert fake.calls == []


def test_enhance_requires_a_model(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(model="  "),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 422
    assert fake.calls == []


def test_enhance_enforces_the_message_size_limit(make_client, upstream):
    fake = upstream(completion("Rewritten."))
    client = make_client(SWITCHYARD_MAX_MESSAGE_CHARS="100")
    response = client.post(
        "/api/enhance",
        json=payload(text="x" * 101),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 422
    assert fake.calls == []


def test_enhance_rejects_an_oversized_body(make_client, upstream):
    fake = upstream(completion("Rewritten."))
    client = make_client(SWITCHYARD_MAX_REQUEST_BYTES="1024")
    response = client.post(
        "/api/enhance",
        json=payload(text="x" * 4000),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 413
    assert fake.calls == []


@pytest.mark.parametrize(
    "base_url",
    [
        "http://gateway.example.com/v1",
        "https://127.0.0.1/v1",
        "https://10.0.0.5/v1",
        "https://localhost/v1",
        "https://user:pass@gateway.example.com/v1",
    ],
)
def test_enhance_applies_the_custom_endpoint_policy(client, upstream, base_url):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(provider="custom", base_url=base_url),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 400
    assert response.json()["error"] == "enhance_failed"
    assert response.json()["kind"] == "request_error"
    assert fake.calls == []


def test_enhance_custom_endpoint_requires_a_base_url(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(provider="custom"),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 400
    assert fake.calls == []


def test_enhance_ignores_a_base_url_for_an_allowlisted_provider(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(base_url="https://evil.example.com/v1"),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 200
    assert fake.calls[0]["url"].startswith("https://api.groq.com/")


def test_enhance_maps_a_rate_limit_to_a_switchable_failure(client, upstream):
    upstream(FakeResponse(status_code=429, headers={"Retry-After": "7"}, body=b"slow down"))
    response = client.post(
        "/api/enhance",
        json=payload(),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 502
    body = response.json()
    assert body["error"] == "enhance_failed"
    assert body["kind"] == "switch"


def test_enhance_maps_a_rejected_key(client, upstream):
    upstream(FakeResponse(status_code=401, body=b'{"error":"bad key"}'))
    response = client.post(
        "/api/enhance",
        json=payload(),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 400
    assert response.json()["kind"] == "key_rejected"


def test_enhance_maps_a_blocked_request(client, upstream):
    upstream(FakeResponse(status_code=400, body=b'{"error":"content blocked"}'))
    response = client.post(
        "/api/enhance",
        json=payload(),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 400
    assert response.json()["kind"] == "request_error"


def test_enhance_rejects_an_empty_completion(client, upstream):
    upstream(completion("   "))
    response = client.post(
        "/api/enhance",
        json=payload(),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 502
    assert response.json()["kind"] == "switch"


def test_enhance_rejects_unreadable_completion(client, upstream):
    upstream(FakeResponse(status_code=200, body=b"not json"))
    response = client.post(
        "/api/enhance",
        json=payload(),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 502
    assert response.json()["kind"] == "switch"


def test_enhance_never_echoes_the_draft(client, upstream):
    marker = "DRAFTMARKER-77aa" + str(len(DRAFT))
    upstream(FakeResponse(status_code=500, body=b'{"error":"boom"}'))
    response = client.post(
        "/api/enhance",
        json=payload(text=marker),
        headers={"X-Provider-Key": "sk-secret-key-123"},
    )
    assert response.status_code == 502
    assert marker not in response.text
    assert "sk-secret-key-123" not in response.text
    body = json.dumps(response.json())
    assert "boom" not in body


def test_enhance_in_image_mode_uses_the_image_instruction(client, upstream):
    fake = upstream(completion("A weathered lighthouse at dusk, wide shot."))
    response = client.post(
        "/api/enhance",
        json=payload(text="a lighthouse", mode="image"),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 200
    instruction = fake.calls[0]["json"]["messages"][0]["content"]
    assert "draft image prompt" in instruction
    assert "aspect ratio hints" in instruction
    assert "Never invent specific people" in instruction
    assert "Return only the rewritten prompt" in instruction


def test_enhance_text_mode_stays_the_default(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 200
    instruction = fake.calls[0]["json"]["messages"][0]["content"]
    assert "draft prompt so an AI assistant" in instruction


def test_enhance_rejects_an_unknown_mode(client, upstream):
    fake = upstream(completion("Rewritten."))
    response = client.post(
        "/api/enhance",
        json=payload(mode="video"),
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 422
    assert fake.calls == []
