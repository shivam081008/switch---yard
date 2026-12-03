"""Security header, rate limit and request limit tests."""

from __future__ import annotations

from backend.security import CSP_POLICY


def _required_headers(response):
    return {
        "content-security-policy": response.headers.get("content-security-policy"),
        "x-content-type-options": response.headers.get("x-content-type-options"),
        "referrer-policy": response.headers.get("referrer-policy"),
        "permissions-policy": response.headers.get("permissions-policy"),
        "cross-origin-opener-policy": response.headers.get("cross-origin-opener-policy"),
        "cross-origin-resource-policy": response.headers.get("cross-origin-resource-policy"),
        "x-frame-options": response.headers.get("x-frame-options"),
    }


def test_headers_on_api_response(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    headers = _required_headers(response)
    assert headers["content-security-policy"] == CSP_POLICY
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["referrer-policy"] == "no-referrer"
    assert headers["x-frame-options"] == "DENY"
    assert "geolocation=()" in headers["permissions-policy"]
    assert headers["cross-origin-opener-policy"] == "same-origin"
    assert headers["cross-origin-resource-policy"] == "same-origin"


def test_csp_exact_value():
    assert CSP_POLICY == (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self'; "
        "img-src 'self' blob: data:; "
        "font-src 'self'; "
        "connect-src 'self'; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "form-action 'self'; "
        "frame-ancestors 'none'; "
        "manifest-src 'self'; "
        "worker-src 'self'"
    )
    assert "'unsafe-inline'" not in CSP_POLICY
    assert "'unsafe-eval'" not in CSP_POLICY
    assert "http://" not in CSP_POLICY
    assert "https://" not in CSP_POLICY


def test_headers_on_html_pages(client):
    for path in ("/", "/settings", "/help", "/chats"):
        response = client.get(path)
        assert response.status_code == 200
        assert response.headers["content-security-policy"] == CSP_POLICY
        assert response.headers["cache-control"] == "no-cache"


def test_headers_on_static_files(client):
    response = client.get("/css/tokens.css")
    assert response.status_code == 200
    assert response.headers["content-security-policy"] == CSP_POLICY
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "max-age" in response.headers["cache-control"]


def test_versioned_asset_gets_long_cache(client, settings):
    response = client.get(f"/css/tokens.css?v={settings.asset_version}")
    assert response.headers["cache-control"] == "public, max-age=31536000, immutable"
    unversioned = client.get("/css/tokens.css")
    assert unversioned.headers["cache-control"] == "public, max-age=300"
    module = client.get("/js/chat.js")
    assert module.headers["cache-control"] == "no-cache"


def test_headers_on_404_page(client):
    response = client.get("/does-not-exist")
    assert response.status_code == 404
    assert response.headers["content-security-policy"] == CSP_POLICY


def test_headers_on_validation_error(client):
    response = client.post("/api/chat/stream", json={"provider": "groq"})
    assert response.status_code == 422
    assert response.headers["content-security-policy"] == CSP_POLICY


def test_hsts_only_in_production(make_client):
    development = make_client(SWITCHYARD_ENV="development")
    assert "strict-transport-security" not in development.get("/api/health").headers
    production = make_client(SWITCHYARD_ENV="production")
    response = production.get("/api/health")
    assert response.headers["strict-transport-security"].startswith("max-age=31536000")


def test_rate_limit_triggers_and_recovers(make_client):
    limited = make_client(
        SWITCHYARD_RATE_LIMIT_REQUESTS="3",
        SWITCHYARD_RATE_LIMIT_WINDOW_SECONDS="60",
    )
    statuses = [limited.get("/api/health").status_code for _ in range(4)]
    assert statuses[:3] == [200, 200, 200]
    assert statuses[3] == 429
    blocked = limited.get("/api/health")
    assert blocked.json()["error"] == "rate_limited"
    assert blocked.status_code == 429
    assert blocked.headers["retry-after"] == "60"
    limited.app.state.limiter.reset()
    assert limited.get("/api/health").status_code == 200


def test_oversized_body_rejected(make_client):
    limited = make_client(SWITCHYARD_MAX_REQUEST_BYTES="2048")
    payload = {"provider": "groq", "model": "m", "messages": [{"role": "user", "content": "x" * 5000}]}
    response = limited.post("/api/chat/stream", json=payload)
    assert response.status_code == 413
    assert response.json()["error"] == "request_too_large"
    assert response.headers["content-security-policy"] == CSP_POLICY


def test_provider_allowlist_rejects_unknown_provider(client, upstream):
    upstream()
    response = client.post(
        "/api/chat/stream",
        json={"provider": "not-a-provider", "model": "m", "messages": [{"role": "user", "content": "hi"}]},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 400
    assert response.json()["error"] == "unknown_provider"


def test_request_validation_limits(client, settings):
    too_many = [
        {"role": "user", "content": "hi"} for _ in range(settings.max_messages + 1)
    ]
    response = client.post(
        "/api/chat/stream",
        json={"provider": "groq", "model": "m", "messages": too_many},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_request"

    long_message = "a" * (settings.max_message_chars + 10)
    response = client.post(
        "/api/chat/stream",
        json={"provider": "groq", "model": "m", "messages": [{"role": "user", "content": long_message}]},
        headers={"X-Provider-Key": "sk-test"},
    )
    assert response.status_code == 422


def test_unknown_api_route_is_json(client):
    response = client.get("/api/nope")
    assert response.status_code == 404
    assert response.json()["error"] == "not_found"


def test_assets_are_not_listed_by_directory(client):
    response = client.get("/assets/../backend/main.py")
    assert response.status_code in (404, 400)
