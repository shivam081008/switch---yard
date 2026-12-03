"""Launch readiness: policy files, PWA assets, error pages and headers."""

from __future__ import annotations

import json
import logging

import pytest
from fastapi.testclient import TestClient

from backend.main import create_app

PUBLIC_PAGES = [
    "/",
    "/how-it-works",
    "/help",
    "/privacy",
    "/terms",
    "/whats-new",
]


def test_robots_points_at_the_absolute_sitemap(client, settings):
    response = client.get("/robots.txt")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert "User-agent: *" in response.text
    assert "Disallow: /api/" in response.text
    assert f"Sitemap: {settings.site_url}/sitemap.xml" in response.text


def test_sitemap_lists_only_public_pages_with_absolute_urls(client, settings):
    response = client.get("/sitemap.xml")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/xml")
    assert response.text.startswith('<?xml version="1.0"')
    for page in PUBLIC_PAGES:
        assert f"<loc>{settings.site_url}{page}</loc>" in response.text
    assert "/api/" not in response.text
    assert "noindex" not in response.text


def test_security_txt_has_contact_expiry_and_languages(client, settings):
    response = client.get("/.well-known/security.txt")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert f"Contact: mailto:{settings.contact_email}" in response.text
    assert f"Expires: {settings.security_expires}" in response.text
    assert "Preferred-Languages:" in response.text
    assert f"Canonical: {settings.site_url}/.well-known/security.txt" in response.text


def test_manifest_is_served_with_its_own_content_type(client):
    response = client.get("/manifest.webmanifest")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/manifest+json")
    assert response.headers["cache-control"] == "no-cache"
    manifest = json.loads(response.text)
    assert manifest["name"] == "Switchyard"
    assert manifest["display"] == "standalone"
    assert manifest["scope"] == "/"
    sizes = {(icon["sizes"], icon["purpose"]) for icon in manifest["icons"]}
    assert ("192x192", "any") in sizes
    assert ("512x512", "any") in sizes
    assert ("512x512", "maskable") in sizes


def test_service_worker_has_the_right_type_scope_and_cache_policy(client):
    response = client.get("/sw.js")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/javascript")
    assert response.headers["service-worker-allowed"] == "/"
    assert response.headers["cache-control"] == "no-cache"
    assert "APP_VERSION" in response.text
    assert "/api" in response.text
    assert "caches.open" in response.text


@pytest.mark.parametrize("path", ["/", "/sw.js", "/manifest.webmanifest", "/robots.txt", "/404", "/whats-new"])
def test_security_headers_on_every_new_response(client, path):
    response = client.get(path)
    assert "content-security-policy" in response.headers
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"]


def test_unknown_page_returns_the_translated_404_with_status(client):
    response = client.get("/this-page-does-not-exist")
    assert response.status_code == 404
    assert response.headers["content-type"].startswith("text/html")
    assert "Page not found" in response.text
    assert "site-header" in response.text


def test_named_error_pages_render(client):
    assert client.get("/offline").status_code == 200
    assert "You are offline" in client.get("/offline").text
    limited = client.get("/429")
    assert limited.status_code == 200
    assert "Too many requests" in limited.text
    broken = client.get("/500")
    assert broken.status_code == 200
    assert "Something went wrong" in broken.text
    for page in ("/offline", "/429", "/500"):
        assert "assets/social-preview.png" in client.get(page).text


def test_rate_limited_page_is_html_and_api_stays_json(make_client):
    limited = make_client(SWITCHYARD_RATE_LIMIT_REQUESTS="2", SWITCHYARD_RATE_LIMIT_WINDOW_SECONDS="60")
    assert limited.get("/robots.txt").status_code == 200
    assert limited.get("/robots.txt").status_code == 200
    page = limited.get("/robots.txt")
    assert page.status_code == 429
    assert page.headers["content-type"].startswith("text/html")
    assert page.headers["retry-after"] == "60"
    assert "Too many requests" in page.text
    limited.app.state.limiter.reset()
    api = make_client(SWITCHYARD_RATE_LIMIT_REQUESTS="1")
    first = api.get("/api/health")
    assert first.status_code == 200
    blocked = api.get("/api/health")
    assert blocked.status_code == 429
    assert blocked.headers["content-type"].startswith("application/json")
    assert blocked.json()["error"] == "rate_limited"


def test_internal_error_page_hides_details_and_api_returns_json():
    app = create_app()

    from starlette.routing import Route

    async def boom_page(request):
        raise RuntimeError("secret sk-live-should-not-leak")

    async def boom_api(request):
        raise RuntimeError("secret sk-live-should-not-leak")

    app.router.routes.insert(0, Route("/api/boom", boom_api))
    app.router.routes.insert(0, Route("/boom-page", boom_page))

    with TestClient(app, raise_server_exceptions=False) as client:
        page = client.get("/boom-page")
        assert page.status_code == 500
        assert page.headers["content-type"].startswith("text/html")
        assert "Something went wrong" in page.text
        assert "sk-live" not in page.text
        assert "Traceback" not in page.text
        api = client.get("/api/boom")
        assert api.status_code == 500
        assert api.headers["content-type"].startswith("application/json")
        assert api.json() == {
            "error": "server_error",
            "message": "The server could not finish the request.",
        }
        assert "sk-live" not in api.text


def test_version_route_matches_the_single_source(client):
    from backend.config import FRONTEND_DIR, app_version

    response = client.get("/version.json")
    assert response.status_code == 200
    assert response.json()["version"] == app_version(FRONTEND_DIR)
    assert response.headers["cache-control"] == "no-cache"


def test_logs_do_not_contain_request_bodies_or_keys(caplog):
    app = create_app()

    @app.post("/api/log-test")
    async def log_test():
        logging.getLogger("switchyard.test").warning("request failed")
        raise RuntimeError("provider said no")

    with caplog.at_level(logging.WARNING):
        with TestClient(app, raise_server_exceptions=False) as client:
            client.post(
                "/api/log-test",
                json={"messages": [{"role": "user", "content": "private message text"}]},
                headers={"X-Provider-Key": "sk-live-secret-value"},
            )
    text = caplog.text
    assert "private message text" not in text
    assert "sk-live-secret-value" not in text


NEW_STATIC_FILES = [
    "/js/composer.js",
    "/js/tokens.js",
    "/js/key-scan.js",
    "/js/settings-safety.js",
    "/js/vendor/katex/katex.min.js",
    "/css/katex.css",
    "/assets/notify.wav",
    "/assets/favicon-streaming.svg",
    "/assets/favicon-ready.svg",
    "/assets/favicon-dark.svg",
]


@pytest.mark.parametrize("path", NEW_STATIC_FILES)
def test_every_new_static_file_keeps_the_security_headers(client, path):
    response = client.get(path)
    assert response.status_code == 200, path
    policy = response.headers["content-security-policy"]
    assert "default-src 'self'" in policy
    assert "script-src 'self'" in policy
    assert "object-src 'none'" in policy
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"


def test_katex_stylesheet_is_self_hosted(client):
    css = client.get("/css/katex.css").text
    assert "/assets/fonts/katex/" in css
    assert "https://" not in css
    assert "http://" not in css


def test_health_endpoint_used_by_the_container_healthcheck(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers["cache-control"] == "no-store"


def test_notify_tone_is_a_small_local_asset(client):
    response = client.get("/assets/notify.wav")
    assert response.headers["content-type"].startswith("audio/")
    assert len(response.content) < 64_000
