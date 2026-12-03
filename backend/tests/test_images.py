"""Image generation tests. Every upstream call is faked, no network is used."""

from __future__ import annotations

import base64
import logging

import pytest

from backend.image_providers.registry import IMAGE_ADAPTERS
from backend.images import (
    MAX_IMAGE_BYTES,
    image_dimensions,
    sniff_image,
    validate_image_bytes,
)
from backend.providers.base import UpstreamFailure, usage_from_headers
from backend.security import BlockedURLError, PinnedTarget

from .conftest import json_payload
from .fakes import FakeResponse, parse_sse_events

PNG = bytes.fromhex(
    "89504e470d0a1a0a"
    "0000000d49484452"
    "0000004000000040"
    "0806000000"
    "00000000"
)
JPEG = (
    b"\xff\xd8"
    b"\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    b"\xff\xc0\x00\x11\x08\x00\x40\x00\x40\x03\x01\x11\x00\x02\x11\x00\x03\x11\x00"
    b"\xff\xd9"
)
WEBP = (
    b"RIFF"
    b"\x24\x00\x00\x00"
    b"WEBP"
    b"VP8X"
    b"\x0a\x00\x00\x00"
    b"\x00\x00\x00\x00"
    b"\x7f\x00\x00"
    b"\x3f\x00\x00"
)


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


@pytest.fixture
def public_urls(monkeypatch):
    """Treat every https address as public so no test needs DNS."""
    import backend.images as images_module

    def fake(raw_url: str) -> PinnedTarget:
        return PinnedTarget(
            url=raw_url,
            hostname="images.example.com",
            address="8.8.8.8",
            host_header="images.example.com",
            port=443,
            extensions={"sni_hostname": "images.example.com"},
        )

    monkeypatch.setattr(images_module, "validate_outbound_url", fake)
    return fake


def image_payload(**overrides):
    payload = {
        "provider": "openai",
        "model": "gpt-image-1",
        "prompt": "A red chair beside a window",
        "count": 1,
    }
    payload.update(overrides)
    return payload


def post_image(client, payload, key="test-key"):
    return client.post(
        "/api/image/generate", json=payload, headers={"X-Provider-Key": key}
    )


def test_image_provider_catalog_is_public_metadata(client):
    data = client.get("/api/image/providers").json()
    ids = {item["id"] for item in data["providers"]}
    assert {
        "openai",
        "google",
        "stability",
        "bfl",
        "xai",
        "together",
        "fal",
        "openrouter",
        "custom",
    } <= ids
    for item in data["providers"]:
        assert item["capabilities"] == ["image"]
        assert item["unit"] == "images"
        assert item["supports"]
        assert item["keyPage"].startswith("https://")
    free = {item["id"] for item in data["providers"] if item["freeTier"]}
    assert {"google", "together"} <= free


@pytest.mark.parametrize(
    "overrides",
    [
        {"count": 0},
        {"count": 5},
        {"prompt": ""},
        {"size": "10x10"},
        {"size": "9999x100"},
        {"seed": -1},
        {"aspect_ratio": "5:2"},
        {"model": ""},
        {"options": {"unknown": "x"}},
        {"unexpected": True},
    ],
)
def test_image_request_validation(client, overrides):
    response = post_image(client, image_payload(**overrides))
    assert response.status_code == 422


def test_unknown_image_provider_is_a_plain_error(client):
    response = post_image(client, image_payload(provider="nope"))
    assert response.status_code == 400
    assert response.json()["kind"] == "request_error"


def test_missing_image_key_is_rejected(client):
    response = post_image(client, image_payload(), key="")
    assert response.status_code == 401
    assert response.json()["kind"] == "key_rejected"
    assert "No API key" in response.json()["message"]


def test_openai_formats_request_and_parses_base64(client, upstream, public_urls):
    fake = upstream(FakeResponse(json_body={"data": [{"b64_json": b64(PNG), "revised_prompt": "A chair"}]}))
    response = post_image(
        client, image_payload(count=2, size="512x512"), key="sk-test-secret"
    )
    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "openai"
    assert body["images"][0]["mime"] == "image/png"
    assert (body["images"][0]["width"], body["images"][0]["height"]) == (64, 64)
    assert body["images"][0]["revisedPrompt"] == "A chair"
    call = fake.calls[0]
    assert call["url"] == "https://api.openai.com/v1/images/generations"
    assert call["json"]["response_format"] == "b64_json"
    assert call["json"]["n"] == 2
    assert call["json"]["size"] == "512x512"
    assert call["headers"]["Authorization"] == "Bearer sk-test-secret"


def test_google_imagen_formats_request(client, upstream, public_urls):
    fake = upstream(
        json_body={"predictions": [{"bytesBase64Encoded": b64(PNG), "mimeType": "image/png"}]}
    )
    response = post_image(
        client,
        image_payload(
            provider="google",
            model="imagen-3.0-generate-002",
            aspect_ratio="16:9",
            negative_prompt="blurry",
            seed=7,
        ),
    )
    assert response.status_code == 200
    call = fake.calls[0]
    assert call["url"].endswith(":predict")
    assert call["json"]["instances"][0]["prompt"].startswith("A red chair")
    parameters = call["json"]["parameters"]
    assert parameters["aspectRatio"] == "16:9"
    assert parameters["negativePrompt"] == "blurry"
    assert parameters["seed"] == 7


def test_google_gemini_image_uses_generate_content(client, upstream, public_urls):
    upstream(
        json_body={
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {"text": "Here is the image"},
                            {"inlineData": {"mimeType": "image/png", "data": b64(PNG)}},
                        ]
                    }
                }
            ]
        }
    )
    response = post_image(
        client, image_payload(provider="google", model="gemini-2.5-flash-image")
    )
    assert response.status_code == 200
    assert response.json()["images"][0]["mime"] == "image/png"


def test_stability_uses_form_fields(client, upstream, public_urls):
    fake = upstream(FakeResponse(json_body={"image": b64(WEBP), "seed": 12}))
    response = post_image(
        client,
        image_payload(provider="stability", model="core", aspect_ratio="3:4"),
    )
    assert response.status_code == 200
    assert response.json()["images"][0]["mime"] == "image/webp"
    call = fake.calls[0]
    assert call["url"] == "https://api.stability.ai/v2beta/stable-image/generate/core"
    assert call["files"]["prompt"][1].startswith("A red chair")
    assert call["files"]["aspect_ratio"][1] == "3:4"
    assert "json" not in call


def test_stability_count_repeats_the_call_with_stepped_seeds(client, upstream, public_urls):
    fake = upstream(FakeResponse(json_body={"image": b64(WEBP), "seed": 12}))
    response = post_image(
        client,
        image_payload(provider="stability", model="core", aspect_ratio="3:4", count=3, seed=10),
    )
    assert response.status_code == 200
    assert len(response.json()["images"]) == 3
    posts = [call for call in fake.calls if call["method"] == "POST"]
    assert len(posts) == 3
    assert [call["files"]["seed"][1] for call in posts] == ["10", "11", "12"]
    assert all(call["files"]["aspect_ratio"][1] == "3:4" for call in posts)


def test_openai_count_stays_in_one_call(client, upstream, public_urls):
    fake = upstream(FakeResponse(json_body={"data": [{"b64_json": b64(PNG)}]}))
    response = post_image(
        client, image_payload(provider="openai", model="gpt-image-1", count=3)
    )
    assert response.status_code == 200
    assert len(fake.calls) == 1
    assert fake.calls[0]["json"]["n"] == 3


def test_google_gemini_image_sends_aspect_ratio_and_count(client, upstream, public_urls):
    fake = upstream(
        json_body={
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {"inlineData": {"mimeType": "image/png", "data": b64(PNG)}},
                        ]
                    }
                }
            ]
        }
    )
    response = post_image(
        client,
        image_payload(
            provider="google",
            model="gemini-2.5-flash-image",
            aspect_ratio="16:9",
            count=2,
        ),
    )
    assert response.status_code == 200
    config = fake.calls[0]["json"]["generationConfig"]
    assert config["candidateCount"] == 2
    assert config["imageConfig"]["aspectRatio"] == "16:9"


def test_together_and_openrouter_shapes(client, upstream, public_urls):
    for provider, host in (
        ("together", "api.together.xyz"),
        ("openrouter", "openrouter.ai"),
    ):
        fake = upstream(FakeResponse(json_body={"data": [{"b64_json": b64(JPEG)}]}))
        response = post_image(client, image_payload(provider=provider))
        assert response.status_code == 200
        assert host in fake.calls[0]["url"]
        assert response.json()["images"][0]["mime"] == "image/jpeg"


def test_fal_url_is_fetched_server_side(client, upstream, public_urls):
    fake = upstream(
        responses=[
            FakeResponse(json_body={"images": [{"url": "https://fal.media/out.png"}]}),
            FakeResponse(body=PNG, headers={"content-type": "image/png"}),
        ]
    )
    response = post_image(client, image_payload(provider="fal", model="fal-ai/flux/schnell"))
    assert response.status_code == 200
    assert response.json()["images"][0]["data"] == b64(PNG)
    get_call = fake.calls[1]
    assert get_call["method"] == "GET"
    assert get_call["url"] == "https://fal.media/out.png"
    assert get_call["headers"]["Host"] == "images.example.com"
    assert "https://fal.media" not in response.text


def test_bfl_polls_the_job_url(client, upstream, public_urls, monkeypatch):
    monkeypatch.setattr(IMAGE_ADAPTERS["bfl"], "poll_delay_seconds", 0)
    fake = upstream(
        responses=[
            FakeResponse(
                json_body={
                    "id": "job-1",
                    "status": "Pending",
                    "polling_url": "https://api.bfl.ai/v1/get_result?id=job-1",
                }
            ),
            FakeResponse(json_body={"status": "Pending"}),
            FakeResponse(
                json_body={
                    "status": "Ready",
                    "result": {"sample": "https://fal.media/bfl.png", "seed": 4},
                }
            ),
            FakeResponse(body=PNG, headers={"content-type": "image/png"}),
        ]
    )
    response = post_image(client, image_payload(provider="bfl", model="flux-pro-1.1"))
    assert response.status_code == 200, response.text
    assert response.json()["images"][0]["seed"] == 4
    methods = [call["method"] for call in fake.calls]
    assert methods == ["POST", "GET", "GET", "GET"]


def test_bfl_count_repeats_each_job(client, upstream, public_urls, monkeypatch):
    monkeypatch.setattr(IMAGE_ADAPTERS["bfl"], "poll_delay_seconds", 0)
    # Calls run per job first; the finished images are downloaded afterwards,
    # so the byte responses come last.
    job = lambda job_id, sample: [
        FakeResponse(
            json_body={
                "id": job_id,
                "status": "Pending",
                "polling_url": f"https://api.bfl.ai/v1/get_result?id={job_id}",
            }
        ),
        FakeResponse(json_body={"status": "Pending"}),
        FakeResponse(
            json_body={"status": "Ready", "result": {"sample": sample, "seed": 4}}
        ),
    ]
    download = FakeResponse(body=PNG, headers={"content-type": "image/png"})
    fake = upstream(
        responses=job("job-1", "https://fal.media/bfl-1.png")
        + job("job-2", "https://fal.media/bfl-2.png")
        + [download, download]
    )
    response = post_image(
        client, image_payload(provider="bfl", model="flux-pro-1.1", count=2)
    )
    assert response.status_code == 200, response.text
    assert len(response.json()["images"]) == 2
    methods = [call["method"] for call in fake.calls]
    assert methods == ["POST", "GET", "GET", "POST", "GET", "GET", "GET", "GET"]
    urls = [call["url"] for call in fake.calls]
    assert urls[-2:] == ["https://fal.media/bfl-1.png", "https://fal.media/bfl-2.png"]


def test_custom_image_endpoint_keeps_the_base_url(client, upstream, public_urls):
    fake = upstream(FakeResponse(json_body={"data": [{"b64_json": b64(PNG)}]}))
    response = post_image(
        client,
        image_payload(provider="custom", base_url="https://gateway.example.com/v1"),
    )
    assert response.status_code == 200
    call = fake.calls[0]
    assert call["url"] == "https://gateway.example.com/v1/images/generations"
    assert call["headers"]["Host"] == "images.example.com"


def test_private_image_url_is_refused_before_any_request(client, upstream, monkeypatch):
    import backend.images as images_module

    def blocked(_raw_url: str) -> PinnedTarget:
        raise BlockedURLError("The custom endpoint resolves to a private address.")

    monkeypatch.setattr(images_module, "validate_outbound_url", blocked)
    fake = upstream(responses=[FakeResponse(json_body={"images": [{"url": "https://evil.test/a.png"}]})])
    response = post_image(client, image_payload(provider="fal", model="fal-ai/flux/schnell"))
    assert response.status_code == 400
    assert "private" in response.json()["message"].lower()
    assert [call["method"] for call in fake.calls] == ["POST"]


def test_image_redirect_is_not_followed(client, upstream, public_urls):
    upstream(
        responses=[
            FakeResponse(json_body={"images": [{"url": "https://fal.media/a.png"}]}),
            FakeResponse(
                status_code=302,
                body=b"",
                headers={"location": "https://fal.media/b.png"},
            ),
        ]
    )
    response = post_image(client, image_payload(provider="fal", model="fal-ai/flux/schnell"))
    assert response.status_code == 400
    assert "redirect" in response.json()["message"].lower()


def test_oversized_image_is_refused(client, upstream, public_urls):
    upstream(
        responses=[
            FakeResponse(json_body={"images": [{"url": "https://fal.media/a.png"}]}),
            FakeResponse(
                body=PNG,
                headers={
                    "content-type": "image/png",
                    "content-length": str(MAX_IMAGE_BYTES + 1),
                },
            ),
        ]
    )
    response = post_image(client, image_payload(provider="fal", model="fal-ai/flux/schnell"))
    assert response.status_code == 400
    assert "larger" in response.json()["message"].lower()


def test_spoofed_and_svg_types_are_refused(client, upstream, public_urls):
    cases = [
        (WEBP, {"content-type": "image/png"}),
        (b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", {"content-type": "image/png"}),
        (PNG, {"content-type": "image/svg+xml"}),
    ]
    for body, headers in cases:
        upstream(
            responses=[
                FakeResponse(json_body={"images": [{"url": "https://fal.media/a.png"}]}),
                FakeResponse(body=body, headers=headers),
            ]
        )
        response = post_image(client, image_payload(provider="fal", model="fal-ai/flux/schnell"))
        assert response.status_code == 400
        message = response.json()["message"].lower()
        assert "not accepted" in message or "did not match" in message


def test_content_policy_refusal_is_a_plain_message(client, upstream):
    upstream(
        FakeResponse(
            status_code=400,
            body=b'{"error":{"message":"Your request was blocked by the moderation system"}}',
        )
    )
    response = post_image(client, image_payload())
    assert response.status_code == 422
    body = response.json()
    assert body["kind"] == "content_policy"
    assert "declined" in body["message"].lower()
    assert "Try another model" not in body["message"]


def test_image_rate_limit_maps_to_a_switch_with_retry_after(client, upstream):
    upstream(
        FakeResponse(
            status_code=429,
            body=b"slow down",
            headers={"retry-after": "30"},
        )
    )
    response = post_image(client, image_payload())
    assert response.status_code == 502
    assert response.json()["kind"] == "switch"
    assert response.headers["retry-after"] == "30"


def test_image_test_asks_for_confirmation_before_spending_credit(client):
    response = client.post(
        "/api/image/test",
        json={"provider": "openai", "model": "gpt-image-1"},
        headers={"X-Provider-Key": "test-key"},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "cost"
    assert "credits" in response.json()["message"]


def test_image_test_with_confirmation_calls_the_provider(client, upstream, public_urls):
    upstream(FakeResponse(json_body={"data": [{"b64_json": b64(PNG)}]}))
    response = client.post(
        "/api/image/test",
        json={"provider": "openai", "model": "gpt-image-1", "confirm": True},
        headers={"X-Provider-Key": "test-key"},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "valid"


def test_usage_headers_are_whitelisted(client, upstream):
    headers = {
        "x-ratelimit-limit-tokens": "1000",
        "x-ratelimit-remaining-tokens": "250",
        "x-ratelimit-reset-tokens": "30s",
        "set-cookie": "session=secret",
        "x-internal-trace": "do-not-forward",
        "authorization": "Bearer upstream-secret",
    }
    upstream(
        FakeResponse(
            json_body={"data": [{"b64_json": b64(PNG)}]},
            headers=headers,
        )
    )
    response = post_image(client, image_payload())
    assert response.status_code == 200
    usage = response.json()["usage"]
    assert set(usage) == {"limit", "remaining", "resetAt", "unit"}
    assert usage["limit"] == 1000
    assert usage["remaining"] == 250
    assert usage["unit"] == "images"
    assert usage["resetAt"] is not None


def test_chat_usage_limit_event_carries_only_allowed_fields(client, upstream):
    headers = {
        "x-ratelimit-limit-tokens": "20000",
        "x-ratelimit-remaining-tokens": "15000",
        "x-ratelimit-reset-tokens": "1m30s",
        "x-secret-debug": "never-forward",
    }
    upstream(
        FakeResponse(
            chunks=['data: {"choices":[{"delta":{"content":"hello"}}]}\n\n', "data: [DONE]\n\n"],
            headers=headers,
        )
    )
    response = client.post(
        "/api/chat/stream", json=json_payload(), headers={"X-Provider-Key": "k"}
    )
    events = parse_sse_events(response.text)
    limit_events = [event for event in events if event["event"] == "usage_limit"]
    assert limit_events
    data = limit_events[0]["data"]
    assert set(data) == {"limit", "remaining", "resetAt", "unit"}
    assert data["unit"] == "tokens"
    assert "never-forward" not in response.text


def test_usage_from_headers_reads_reset_forms():
    assert usage_from_headers({}) is None
    seconds = usage_from_headers(
        {"x-ratelimit-limit-requests": "10", "x-ratelimit-remaining-requests": "4"},
        now=1_700_000_000_000,
    )
    assert seconds is not None
    assert (seconds.limit, seconds.remaining, seconds.unit) == (10, 4, "requests")
    assert seconds.reset_at is None
    dated = usage_from_headers(
        {
            "x-ratelimit-limit-tokens": "100",
            "x-ratelimit-remaining-tokens": "99",
            "x-ratelimit-reset-tokens": "0s",
        },
        now=1_700_000_000_000,
    )
    assert dated is not None and dated.reset_at == 1_700_000_000_000


def test_image_type_helpers():
    assert sniff_image(PNG) == "image/png"
    assert sniff_image(JPEG) == "image/jpeg"
    assert sniff_image(WEBP) == "image/webp"
    assert sniff_image(b"<svg></svg>") is None
    assert image_dimensions(PNG, "image/png") == (64, 64)
    assert image_dimensions(WEBP, "image/webp") == (128, 64)
    with pytest.raises(UpstreamFailure):
        validate_image_bytes(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>")
    with pytest.raises(UpstreamFailure):
        validate_image_bytes(b"GIF89a")


def test_prompts_and_keys_never_reach_the_log(client, upstream, caplog, public_urls):
    caplog.set_level(logging.DEBUG)
    upstream(FakeResponse(json_body={"data": [{"b64_json": b64(PNG)}]}))
    prompt = "a quiet library with brass lamps"
    post_image(client, image_payload(prompt=prompt), key="sk-log-secret-key")
    text = caplog.text
    assert prompt not in text
    assert "sk-log-secret-key" not in text


def test_new_routes_keep_the_security_headers(client):
    for path in ("/api/image/providers",):
        response = client.get(path)
        assert response.headers["x-content-type-options"] == "nosniff"
        assert "img-src 'self' blob: data:" in response.headers["content-security-policy"]
        assert response.headers["cache-control"] == "no-store"


def test_image_route_is_rate_limited(make_client):
    limited = make_client(SWITCHYARD_RATE_LIMIT_REQUESTS=1)
    assert limited.get("/api/image/providers").status_code == 200
    assert limited.get("/api/image/providers").status_code == 429


def test_image_body_limit_is_enforced(make_client):
    limited = make_client(SWITCHYARD_MAX_REQUEST_BYTES=1024)
    response = limited.post(
        "/api/image/generate",
        json=image_payload(prompt="x" * 4000),
        headers={"X-Provider-Key": "k"},
    )
    assert response.status_code == 413
