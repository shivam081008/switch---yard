"""Vercel deployment: entrypoint, build configuration and platform defaults."""

from __future__ import annotations

import fnmatch
import importlib
import json

from fastapi import FastAPI

from backend.config import BASE_DIR, load_settings
from backend.main import app as backend_app

VERCEL_JSON = BASE_DIR / "vercel.json"

SERVED_AT_RUNTIME = (
    "index.html",
    "frontend/index.html",
    "frontend/chats.html",
    "frontend/sw.js",
    "frontend/manifest.webmanifest",
    "frontend/css/base.css",
    "frontend/js/app.js",
    "frontend/assets/logo.svg",
    "frontend/locales/en.json",
    "backend/main.py",
    "backend/config.py",
    "backend/routes/chat.py",
    "backend/providers/registry.py",
    "requirements.txt",
)


def _config() -> dict:
    return json.loads(VERCEL_JSON.read_text(encoding="utf-8"))


def test_entrypoint_exposes_the_same_app_as_backend_main():
    module = importlib.import_module("index")
    assert isinstance(module.app, FastAPI)
    assert module.app is backend_app


def test_config_points_at_the_entrypoint_with_a_hobby_safe_duration():
    # 60 seconds is the ceiling that works on the Hobby plan with or without
    # Fluid compute, and it matches the 60 second upstream timeout in
    # backend/config.py, so a request cannot outlive the function anyway.
    # 300 was rejected on Hobby projects without Fluid compute with
    # "maxDuration between 1 and 60 for plan hobby".
    data = _config()
    assert data["framework"] == "fastapi"
    entry = data["functions"]["index.py"]
    assert entry["maxDuration"] == 60


def test_bundle_exclusions_keep_tests_and_browser_specs_out():
    excluded = _config()["functions"]["index.py"]["excludeFiles"]
    for pattern in ("backend/tests/**", "frontend/tests/**", "frontend/e2e/**"):
        assert pattern in excluded, f"{pattern} is bundled for no reason"


def test_requirements_have_no_uvicorn_standard_extras():
    # Vercel loads the ASGI app directly and never runs uvicorn, so the
    # [standard] extras (uvloop, httptools) only add bundle size and build
    # risk. Plain uvicorn still serves local development and Docker.
    text = (BASE_DIR / "requirements.txt").read_text(encoding="utf-8")
    assert "uvicorn[standard]" not in text
    assert "uvicorn==" in text


def test_bundle_exclusions_keep_every_file_the_app_serves():
    excluded = [part for part in _config()["functions"]["index.py"]["excludeFiles"].strip("{}").split(",") if part]
    assert excluded
    for pattern in excluded:
        for path in SERVED_AT_RUNTIME:
            assert not fnmatch.fnmatch(path, pattern), f"{pattern} drops {path}"


def test_vercel_deployment_uses_its_own_origin_and_production(monkeypatch):
    monkeypatch.delenv("SWITCHYARD_ENV", raising=False)
    monkeypatch.delenv("SWITCHYARD_SITE_URL", raising=False)
    monkeypatch.delenv("VERCEL_PROJECT_PRODUCTION_URL", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("VERCEL_URL", "switchyard-abc123.vercel.app")
    settings = load_settings()
    assert settings.environment == "production"
    assert settings.is_production is True
    assert settings.site_url == "https://switchyard-abc123.vercel.app"


def test_production_domain_wins_over_the_preview_host(monkeypatch):
    monkeypatch.delenv("SWITCHYARD_SITE_URL", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("VERCEL_URL", "switchyard-abc123.vercel.app")
    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "switchyard.example.com")
    settings = load_settings()
    assert settings.site_url == "https://switchyard.example.com"


def test_explicit_configuration_still_overrides_the_platform(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("VERCEL_URL", "switchyard-abc123.vercel.app")
    monkeypatch.setenv("SWITCHYARD_ENV", "development")
    monkeypatch.setenv("SWITCHYARD_SITE_URL", "https://switchyard.example.com/")
    settings = load_settings()
    assert settings.environment == "development"
    assert settings.site_url == "https://switchyard.example.com"


def test_local_runs_keep_the_loopback_origin(monkeypatch):
    monkeypatch.delenv("SWITCHYARD_ENV", raising=False)
    monkeypatch.delenv("SWITCHYARD_SITE_URL", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("VERCEL_URL", raising=False)
    monkeypatch.delenv("VERCEL_PROJECT_PRODUCTION_URL", raising=False)
    settings = load_settings()
    assert settings.environment == "development"
    assert settings.site_url == "http://127.0.0.1:8000"
