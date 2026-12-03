"""Proof that keys and message content are never logged, echoed or written."""

from __future__ import annotations

import logging
from pathlib import Path

import httpx

from .fakes import FakeResponse, openai_sse

FAKE_KEY = "sk-test-PRIVACYKEY-9f8e7d6c5b4a"
MESSAGE_MARKER = "PRIVACYMESSAGEMARKER-abc123xyz"


class _Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.messages: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.messages.append(record.getMessage())
        except Exception:  # pragma: no cover - defensive
            self.messages.append(str(record.msg))


def _install_capture() -> tuple[_Capture, int]:
    capture = _Capture()
    root = logging.getLogger()
    previous_level = root.level
    root.setLevel(logging.DEBUG)
    root.addHandler(capture)
    return capture, previous_level


def _remove_capture(capture: _Capture, previous_level: int) -> None:
    root = logging.getLogger()
    root.removeHandler(capture)
    root.setLevel(previous_level)


def test_key_and_message_never_leave_the_process(
    client, upstream, capsys, monkeypatch, tmp_path
):
    monkeypatch.chdir(tmp_path)
    capture, previous_level = _install_capture()
    try:
        upstream(FakeResponse(chunks=openai_sse(["Hello from the model"])))
        response = client.post(
            "/api/chat/stream",
            json={
                "provider": "groq",
                "model": "llama-3.3-70b-versatile",
                "messages": [{"role": "user", "content": MESSAGE_MARKER}],
            },
            headers={"X-Provider-Key": FAKE_KEY},
        )
        assert response.status_code == 200
        assert "Hello from the model" in response.text

        upstream(
            FakeResponse(
                status_code=500,
                body=b'{"error":{"message":"upstream exploded with sk-test-PRIVACYKEY"}}',
            )
        )
        failing = client.post(
            "/api/chat/stream",
            json={
                "provider": "groq",
                "model": "llama-3.3-70b-versatile",
                "messages": [{"role": "user", "content": MESSAGE_MARKER}],
            },
            headers={"X-Provider-Key": FAKE_KEY},
        )
        upstream(post_error=httpx.ConnectError("refused"))
        broken = client.post(
            "/api/summarize",
            json={
                "provider": "groq",
                "model": "llama-3.3-70b-versatile",
                "messages": [{"role": "user", "content": MESSAGE_MARKER}],
            },
            headers={"X-Provider-Key": FAKE_KEY},
        )
        enhanced = client.post(
            "/api/enhance",
            json={
                "provider": "groq",
                "model": "llama-3.3-70b-versatile",
                "text": MESSAGE_MARKER,
            },
            headers={"X-Provider-Key": FAKE_KEY},
        )
        broken_enhance = client.post(
            "/api/enhance",
            json={
                "provider": "groq",
                "model": "llama-3.3-70b-versatile",
                "text": MESSAGE_MARKER,
            },
            headers={"X-Provider-Key": FAKE_KEY},
        )
        invalid = client.post(
            "/api/chat/stream",
            json={
                "provider": "groq",
                "model": "m",
                "messages": [{"role": "user", "content": "x"}],
                "temperature": 99,
            },
            headers={"X-Provider-Key": FAKE_KEY},
        )
    finally:
        _remove_capture(capture, previous_level)

    outputs = {
        "success response": response.text,
        "failure response": failing.text,
        "summarize failure": broken.text,
        "enhance failure": enhanced.text,
        "enhance connection failure": broken_enhance.text,
        "validation response": invalid.text,
        "logs": "\n".join(capture.messages),
        "stdout": capsys.readouterr().out,
    }
    for name, text in outputs.items():
        assert FAKE_KEY not in text, f"the key leaked into {name}"
        assert "PRIVACYKEY" not in text, f"part of the key leaked into {name}"
        assert MESSAGE_MARKER not in text, f"the message leaked into {name}"

    written = [path for path in Path(tmp_path).rglob("*") if path.is_file()]
    assert written == []
    assert "upstream exploded" not in failing.text


def test_no_request_logging_configuration_leaks_content():
    uvicorn_access = logging.getLogger("uvicorn.access")
    assert uvicorn_access.disabled is True


def test_error_events_are_generic(client, upstream):
    upstream(FakeResponse(status_code=401, body=b'{"error":"bad key sk-secret-1234"}'))
    response = client.post(
        "/api/chat/stream",
        json={
            "provider": "openai",
            "model": "gpt-4.1-mini",
            "messages": [{"role": "user", "content": "hi"}],
        },
        headers={"X-Provider-Key": "sk-secret-1234"},
    )
    assert "sk-secret-1234" not in response.text
    assert "bad key" not in response.text
    assert "key_rejected" in response.text
