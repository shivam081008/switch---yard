"""SSRF protection tests: scheme, credentials, address ranges and pinning."""

from __future__ import annotations

import ipaddress

import pytest

from backend import http_client, security
from backend.config import load_settings
from backend.security import (
    BlockedURLError,
    is_blocked_address,
    validate_outbound_url,
)

from .fakes import FakeResponse, openai_sse, parse_sse_events


def check(url: str, addresses: list[str] | None = None):
    resolver = (lambda host: addresses) if addresses is not None else None
    return validate_outbound_url(url, resolver=resolver)


@pytest.mark.parametrize(
    "url",
    [
        "http://example.com/v1",
        "ftp://example.com/v1",
        "ws://example.com/v1",
        "//example.com/v1",
        "https://user:pass@example.com/v1",
        "https://user@example.com/v1",
        "https:///v1",
        "",
        "   ",
        "https://localhost/v1",
        "https://api.localhost/v1",
        "https://metadata.google.internal/v1",
        "https://printer.local/v1",
        "https://gateway.internal/v1",
        "https://127.0.0.1/v1",
        "https://10.1.2.3/v1",
        "https://172.16.5.5/v1",
        "https://192.168.0.10/v1",
        "https://169.254.169.254/latest/meta-data",
        "https://0.0.0.0/v1",
        "https://100.64.0.1/v1",
        "https://198.18.0.1/v1",
        "https://[::1]/v1",
        "https://[fe80::1]/v1",
        "https://[fc00::1]/v1",
        "https://[::ffff:127.0.0.1]/v1",
        "https://example.com:99999999/v1",
    ],
)
def test_blocked_urls(url: str):
    with pytest.raises(BlockedURLError):
        check(url)


def test_names_resolving_to_private_addresses_are_blocked():
    for address in ("10.0.0.5", "192.168.1.20", "127.0.0.1", "169.254.169.254", "::1"):
        with pytest.raises(BlockedURLError):
            check("https://internal.example.com/v1", [address])


def test_one_private_address_in_the_answer_blocks_the_target():
    with pytest.raises(BlockedURLError):
        check("https://example.com/v1", ["93.184.216.34", "10.0.0.7"])


def test_unresolvable_name_is_blocked():
    with pytest.raises(BlockedURLError):
        check("https://nothing.example.invalid/v1", [])


def test_public_target_is_pinned_to_its_address():
    target = check("https://gateway.example.com/v1", ["93.184.216.34"])
    assert target.url == "https://93.184.216.34/v1"
    assert target.hostname == "gateway.example.com"
    assert target.host_header == "gateway.example.com"
    assert target.request_extensions() == {"sni_hostname": "gateway.example.com"}


def test_port_is_preserved_and_shown_in_host_header():
    target = check("https://gateway.example.com:8443/openai/v1", ["93.184.216.34"])
    assert target.url == "https://93.184.216.34:8443/openai/v1"
    assert target.host_header == "gateway.example.com:8443"
    assert target.port == 8443


def test_ipv6_public_address_is_bracketed():
    address = "2606:2800:220:1:248:1893:25c8:1946"
    target = check(f"https://[{address}]/v1")
    assert target.url == f"https://[{address}]/v1"
    assert is_blocked_address(ipaddress.ip_address(address)) is False


def test_redirects_are_never_followed_in_the_client():
    settings = load_settings()
    client = http_client.build_client(settings)
    try:
        assert client.follow_redirects is False
    finally:
        import asyncio

        asyncio.run(client.aclose())


def test_client_ignores_environment_proxies(monkeypatch):
    """Ambient proxy variables must not route pinned calls through a
    proxy, and a bracketed IPv6 literal in NO_PROXY must not crash
    client construction (httpx turns "[::1]" into the unparseable mount
    pattern "all://*[::1]")."""
    for name in (
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
    ):
        monkeypatch.setenv(name, "http://proxy.example.invalid:3128")
    monkeypatch.setenv("NO_PROXY", "localhost,127.0.0.1,::1,[::1]")
    monkeypatch.setenv("no_proxy", "localhost,127.0.0.1,::1,[::1]")
    settings = load_settings()
    client = http_client.build_client(settings)
    try:
        assert client.follow_redirects is False
        assert client.trust_env is False
    finally:
        import asyncio

        asyncio.run(client.aclose())


def test_custom_endpoint_is_rejected_before_any_request(client, upstream, monkeypatch):
    fake = upstream(FakeResponse(chunks=openai_sse(["never"])))
    monkeypatch.setattr(security, "default_resolver", lambda host: ["10.0.0.9"])
    response = client.post(
        "/api/chat/stream",
        json={
            "provider": "custom",
            "model": "my-model",
            "base_url": "https://gateway.example.com/v1",
            "messages": [{"role": "user", "content": "hello"}],
        },
        headers={"X-Provider-Key": "sk-test"},
    )
    events = parse_sse_events(response.text)
    assert events[0]["event"] == "error"
    assert events[0]["data"]["kind"] == "request_error"
    assert fake.calls == []


def test_custom_endpoint_call_is_pinned(client, upstream, monkeypatch):
    fake = upstream(FakeResponse(chunks=openai_sse(["hi"])))
    monkeypatch.setattr(security, "default_resolver", lambda host: ["93.184.216.34"])
    response = client.post(
        "/api/chat/stream",
        json={
            "provider": "custom",
            "model": "my-model",
            "base_url": "https://gateway.example.com/v1",
            "messages": [{"role": "user", "content": "hello"}],
        },
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 200
    assert [event["event"] for event in parse_sse_events(response.text)] == [
        "chunk",
        "done",
    ]
    call = fake.calls[0]
    assert call["url"] == "https://93.184.216.34/v1/chat/completions"
    assert call["headers"]["Host"] == "gateway.example.com"
    assert call["extensions"] == {"sni_hostname": "gateway.example.com"}


def test_custom_endpoint_needs_a_base_url(client, upstream):
    fake = upstream(FakeResponse(chunks=openai_sse(["never"])))
    response = client.post(
        "/api/chat/stream",
        json={
            "provider": "custom",
            "model": "my-model",
            "messages": [{"role": "user", "content": "hello"}],
        },
        headers={"X-Provider-Key": "sk-test"},
    )
    events = parse_sse_events(response.text)
    assert events[0]["data"]["kind"] == "request_error"
    assert "base URL" in events[0]["data"]["message"]
    assert fake.calls == []


def test_redirect_response_is_not_followed(client, upstream, monkeypatch):
    monkeypatch.setattr(security, "default_resolver", lambda host: ["93.184.216.34"])
    fake = upstream(
        FakeResponse(status_code=302, headers={"location": "https://127.0.0.1/steal"})
    )
    response = client.post(
        "/api/chat/stream",
        json={
            "provider": "custom",
            "model": "m",
            "base_url": "https://gateway.example.com/v1",
            "messages": [{"role": "user", "content": "hello"}],
        },
        headers={"X-Provider-Key": "sk-test"},
    )
    events = parse_sse_events(response.text)
    assert events[0]["data"]["kind"] == "request_error"
    assert "redirect" in events[0]["data"]["message"].lower()
    assert len(fake.calls) == 1


def test_allowlisted_provider_ignores_a_client_supplied_base_url(client, upstream):
    fake = upstream(FakeResponse(chunks=openai_sse(["ok"])))
    client.post(
        "/api/chat/stream",
        json={
            "provider": "groq",
            "model": "llama-3.3-70b-versatile",
            "base_url": "https://127.0.0.1/v1",
            "messages": [{"role": "user", "content": "hello"}],
        },
        headers={"X-Provider-Key": "sk-test"},
    )
    assert fake.calls[0]["url"] == "https://api.groq.com/openai/v1/chat/completions"
