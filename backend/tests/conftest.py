"""Shared pytest fixtures."""

from __future__ import annotations

import os
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend import http_client
from backend.config import get_settings, load_settings
from backend.main import create_app

from .fakes import FakeClient, FakeResponse

RATE_LIMIT_ENV = {
    "SWITCHYARD_RATE_LIMIT_REQUESTS": "10000",
    "SWITCHYARD_RATE_LIMIT_WINDOW_SECONDS": "60",
    "SWITCHYARD_ENV": "development",
}


@pytest.fixture(autouse=True)
def _clean_settings_cache():
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def settings(monkeypatch):
    for key, value in RATE_LIMIT_ENV.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    return load_settings()


@pytest.fixture
def app(settings):
    return create_app(settings)


@pytest.fixture
def client(app):
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def make_client(monkeypatch):
    """Build a TestClient with custom environment values."""

    def factory(**env: Any) -> TestClient:
        for key, value in {**RATE_LIMIT_ENV, **env}.items():
            monkeypatch.setenv(key, str(value))
        get_settings.cache_clear()
        application = create_app(load_settings())
        test_client = TestClient(application)
        test_client.__enter__()
        return test_client

    created: list[TestClient] = []

    def wrapped(**env: Any) -> TestClient:
        test_client = factory(**env)
        created.append(test_client)
        return test_client

    yield wrapped
    for test_client in created:
        test_client.__exit__(None, None, None)


@pytest.fixture
def upstream(monkeypatch):
    """Replace the upstream client factory and hand back the fake client."""

    def install(
        response: FakeResponse | None = None,
        responses: list[FakeResponse] | None = None,
        post_error: BaseException | None = None,
        **response_kwargs: Any,
    ) -> FakeClient:
        if response is None and responses is None and response_kwargs:
            response = FakeResponse(**response_kwargs)
        client = FakeClient(
            response=response, responses=responses, post_error=post_error
        )
        monkeypatch.setattr(http_client, "build_client", lambda _settings: client)
        return client

    return install


def json_payload(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "provider": "groq",
        "model": "llama-3.3-70b-versatile",
        "messages": [{"role": "user", "content": "Hello there"}],
    }
    payload.update(overrides)
    return payload


@pytest.fixture(autouse=True)
def _no_real_env_leak():
    original = dict(os.environ)
    yield
    os.environ.clear()
    os.environ.update(original)
