"""Provider model list: filtering, suggestion and the list endpoint."""

from __future__ import annotations

import pytest

from backend.providers.google import GoogleAdapter
from backend.providers.registry import get_adapter
from backend.security import PinnedTarget
from backend.services import (
    filter_chat_models,
    list_provider_models,
    suggest_model,
)
from backend.tests.fakes import FakeResponse

from backend import services as services_module


def test_filter_chat_models_drops_non_chat_ids_and_duplicates():
    assert filter_chat_models(
        [
            "openai/gpt-oss-20b",
            "text-embedding-3-small",
            "whisper-large-v3",
            "meta-llama/llama-guard-4-12b",
            "openai/gpt-oss-20b",
            "gpt-image-1",
            "qwen/qwen3-32b",
        ]
    ) == ["openai/gpt-oss-20b", "qwen/qwen3-32b"]


def test_suggest_model_prefers_a_listed_default():
    assert (
        suggest_model(
            ("openai/gpt-oss-20b", "openai/gpt-oss-120b"),
            ["openai/gpt-oss-120b", "qwen/qwen3-32b"],
        )
        == "openai/gpt-oss-120b"
    )
    assert suggest_model(("a-model",), ["b-model"]) == "b-model"
    assert suggest_model(("a-model",), []) is None


def test_google_parse_models_keeps_only_generate_content_models():
    adapter = GoogleAdapter()
    assert adapter.parse_models(
        {
            "models": [
                {
                    "name": "models/gemini-2.0-flash",
                    "supportedGenerationMethods": ["generateContent"],
                },
                {
                    "name": "models/text-embedding-004",
                    "supportedGenerationMethods": ["embedContent"],
                },
                {"name": "models/gemini-2.5-flash"},
            ]
        }
    ) == ["gemini-2.0-flash", "gemini-2.5-flash"]


def test_custom_models_url_strips_chat_completions_suffix():
    adapter = get_adapter("custom")
    assert (
        adapter.models_url("https://gateway.example.com/v1/chat/completions")
        == "https://gateway.example.com/v1/models"
    )
    assert (
        adapter.models_url("https://gateway.example.com/v1")
        == "https://gateway.example.com/v1/models"
    )


def test_provider_models_groq_suggests_a_live_default(client, upstream):
    fake = upstream(
        FakeResponse(
            status_code=200,
            json_body={
                "data": [
                    {"id": "openai/gpt-oss-120b"},
                    {"id": "text-embedding-3-small"},
                    {"id": "openai/gpt-oss-20b"},
                    {"id": "groq/compound"},
                ]
            },
        )
    )
    response = client.post(
        "/api/provider-models",
        json={"provider": "groq"},
        headers={"X-Provider-Key": "gsk-test"},
    )
    assert response.json() == {
        "status": "ok",
        "models": ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "groq/compound"],
        "suggested": "openai/gpt-oss-20b",
        "message": "The provider listed 3 chat models.",
    }
    assert fake.calls[0]["url"] == "https://api.groq.com/openai/v1/models"
    assert fake.calls[0]["headers"]["Authorization"] == "Bearer gsk-test"
    assert "gsk-test" not in fake.calls[0]["url"]


def test_provider_models_retired_defaults_fall_back_to_first_live_model(
    client, upstream
):
    upstream(
        FakeResponse(
            status_code=200,
            json_body={"data": [{"id": "qwen/qwen3-32b"}, {"id": "moonshotai/kimi-k2-instruct"}]},
        )
    )
    response = client.post(
        "/api/provider-models",
        json={"provider": "groq"},
        headers={"X-Provider-Key": "gsk-test"},
    )
    assert response.json()["suggested"] == "qwen/qwen3-32b"


def test_provider_models_google_filters_by_generation_method(client, upstream):
    upstream(
        FakeResponse(
            status_code=200,
            json_body={
                "models": [
                    {
                        "name": "models/gemini-2.0-flash",
                        "supportedGenerationMethods": ["generateContent"],
                    },
                    {
                        "name": "models/text-embedding-004",
                        "supportedGenerationMethods": ["embedContent"],
                    },
                ]
            },
        )
    )
    response = client.post(
        "/api/provider-models",
        json={"provider": "google"},
        headers={"X-Provider-Key": "AIza-test"},
    )
    assert response.json() == {
        "status": "ok",
        "models": ["gemini-2.0-flash"],
        "suggested": "gemini-2.0-flash",
        "message": "The provider listed 1 chat models.",
    }


def test_provider_models_rejected_key(client, upstream):
    upstream(FakeResponse(status_code=401, body=b'{"error":"invalid key"}'))
    response = client.post(
        "/api/provider-models",
        json={"provider": "openai"},
        headers={"X-Provider-Key": "sk-wrong"},
    )
    assert response.json() == {
        "status": "invalid",
        "models": [],
        "suggested": None,
        "message": "The provider rejected this key.",
    }


def test_provider_models_without_key_does_not_call_upstream(client, upstream):
    fake = upstream(FakeResponse(status_code=200, json_body={"data": []}))
    response = client.post("/api/provider-models", json={"provider": "openai"})
    assert response.json()["status"] == "invalid"
    assert fake.calls == []


def test_provider_models_unknown_provider(client):
    response = client.post(
        "/api/provider-models",
        json={"provider": "nope"},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.json()["status"] == "error"
    assert response.json()["models"] == []


def test_provider_models_missing_list_endpoint_is_an_error(client, upstream):
    upstream(FakeResponse(status_code=404, body=b"not found"))
    response = client.post(
        "/api/provider-models",
        json={"provider": "openai"},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.json()["status"] == "error"
    assert response.json()["suggested"] is None


def test_custom_models_target_uses_the_validated_endpoint(settings, monkeypatch):
    import asyncio

    pinned = PinnedTarget(
        url="https://93.184.216.34/v1",
        hostname="gateway.example.com",
        address="93.184.216.34",
        host_header="gateway.example.com",
        port=443,
        extensions={"sni_hostname": "gateway.example.com"},
    )
    monkeypatch.setattr(
        services_module, "validate_outbound_url", lambda _url: pinned
    )
    fake = FakeResponse(
        status_code=200, json_body={"data": [{"id": "some-chat-model"}]}
    )

    class RecordingClient:
        def __init__(self):
            self.calls = []

        async def get(self, url, **kwargs):
            self.calls.append({"url": url, **kwargs})
            return fake

        async def aclose(self):
            pass

    recording = RecordingClient()
    monkeypatch.setattr(
        services_module.http_client, "build_client", lambda _settings: recording
    )
    result = asyncio.run(
        list_provider_models(
            settings,
            get_adapter("custom"),
            key="secret",
            base_url="https://gateway.example.com/v1",
        )
    )
    assert result["status"] == "ok"
    assert result["models"] == ["some-chat-model"]
    assert recording.calls[0]["url"] == "https://93.184.216.34/v1/models"
    assert recording.calls[0]["headers"]["Host"] == "gateway.example.com"


def test_provider_models_image_kind_lists_only_image_models(client, upstream):
    upstream(
        FakeResponse(
            status_code=200,
            json_body={
                "data": [
                    {"id": "gpt-4o-mini"},
                    {"id": "gpt-image-1"},
                    {"id": "dall-e-3"},
                    {"id": "text-embedding-3-small"},
                ]
            },
        )
    )
    response = client.post(
        "/api/provider-models",
        json={"provider": "openai", "kind": "image"},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.json() == {
        "status": "ok",
        "models": ["gpt-image-1", "dall-e-3"],
        "suggested": "gpt-image-1",
        "message": "The provider listed 2 image models.",
    }


def test_provider_models_image_kind_google_keeps_generate_images_models(
    client, upstream
):
    upstream(
        FakeResponse(
            status_code=200,
            json_body={
                "models": [
                    {
                        "name": "models/imagen-3.0-generate-002",
                        "supportedGenerationMethods": ["generateImages"],
                    },
                    {
                        "name": "models/gemini-2.0-flash",
                        "supportedGenerationMethods": ["generateContent"],
                    },
                    {
                        "name": "models/text-embedding-004",
                        "supportedGenerationMethods": ["embedContent"],
                    },
                ]
            },
        )
    )
    response = client.post(
        "/api/provider-models",
        json={"provider": "google", "kind": "image"},
        headers={"X-Provider-Key": "AIza-test"},
    )
    assert response.json()["models"] == ["imagen-3.0-generate-002"]
    assert response.json()["suggested"] == "imagen-3.0-generate-002"


def test_provider_models_image_kind_custom_prefers_first_image_model(
    settings, monkeypatch
):
    import asyncio

    pinned = PinnedTarget(
        url="https://93.184.216.34/v1",
        hostname="gateway.example.com",
        address="93.184.216.34",
        host_header="gateway.example.com",
        port=443,
        extensions={"sni_hostname": "gateway.example.com"},
    )
    monkeypatch.setattr(
        services_module, "validate_outbound_url", lambda _url: pinned
    )
    fake = FakeResponse(
        status_code=200,
        json_body={"data": [{"id": "custom-chat-1"}, {"id": "custom-image-1"}]},
    )

    class RecordingClient:
        async def get(self, url, **kwargs):
            return fake

        async def aclose(self):
            pass

    monkeypatch.setattr(
        services_module.http_client, "build_client", lambda _settings: RecordingClient()
    )
    result = asyncio.run(
        list_provider_models(
            settings,
            get_adapter("custom"),
            key="secret",
            base_url="https://gateway.example.com/v1",
            kind="image",
        )
    )
    assert result["models"] == ["custom-image-1"]
    assert result["suggested"] == "custom-image-1"
