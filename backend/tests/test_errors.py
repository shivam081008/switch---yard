"""Error classification tests for upstream failures."""

from __future__ import annotations

import httpx
import pytest

from backend.providers.base import classify_exception, classify_status


@pytest.mark.parametrize(
    "status,body,expected_kind",
    [
        (429, "slow down", "switch"),
        (401, "bad key", "key_rejected"),
        (403, "forbidden", "key_rejected"),
        (402, "payment required", "switch"),
        (500, "server error", "switch"),
        (502, "bad gateway", "switch"),
        (503, "unavailable", "switch"),
        (504, "gateway timeout", "switch"),
        (400, "content policy violation", "content_policy"),
        (422, "blocked by the safety system", "content_policy"),
        (400, "You exceeded your current quota", "switch"),
        (400, "insufficient credit", "switch"),
        (400, "model is overloaded", "switch"),
        (404, "unknown model", "request_error"),
        (422, "bad body", "request_error"),
        (301, "moved", "request_error"),
    ],
)
def test_status_classification(status: int, body: str, expected_kind: str):
    failure = classify_status(status, body)
    assert failure.kind == expected_kind
    assert failure.status == status
    assert failure.message


def test_rate_limit_keeps_retry_after():
    failure = classify_status(429, "", retry_after_seconds=42)
    assert failure.retry_after_seconds == 42
    event = failure.to_event()
    assert event["kind"] == "switch"
    assert event["retry_after_seconds"] == 42


def test_error_messages_never_contain_provider_body():
    secret_body = "sk-live-should-not-leak API key invalid"
    failure = classify_status(401, secret_body)
    assert "sk-live" not in failure.message


@pytest.mark.parametrize(
    "exc",
    [httpx.ReadTimeout("slow"), httpx.ConnectTimeout("slow"), httpx.WriteTimeout("slow")],
)
def test_timeouts_are_switchable(exc: Exception):
    failure = classify_exception(exc)
    assert failure.kind == "switch"
    assert "time" in failure.message.lower()


@pytest.mark.parametrize(
    "exc",
    [httpx.ConnectError("refused"), httpx.ReadError("reset"), httpx.RemoteProtocolError("bad")],
)
def test_network_errors_are_switchable(exc: Exception):
    assert classify_exception(exc).kind == "switch"


def test_unknown_exception_is_still_switchable():
    assert classify_exception(RuntimeError("boom")).kind == "switch"
