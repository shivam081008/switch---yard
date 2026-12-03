"""Test doubles for upstream provider calls. No real network access is used."""

from __future__ import annotations

import json
from typing import Any, Iterable


class FakeResponse:
    """Stands in for an httpx response, streaming included."""

    def __init__(
        self,
        status_code: int = 200,
        chunks: Iterable[Any] | None = None,
        body: bytes = b"",
        headers: dict[str, str] | None = None,
        json_body: Any = None,
        error: BaseException | None = None,
    ) -> None:
        self.status_code = status_code
        self.headers = headers or {}
        self._chunks = list(chunks or [])
        self._body = body
        self._json_body = json_body
        self.error = error

    async def aread(self) -> bytes:
        if self.error is not None:
            raise self.error
        return self._body

    async def aiter_bytes(self):
        if self.error is not None:
            raise self.error
        for chunk in self._chunks:
            if isinstance(chunk, BaseException):
                raise chunk
            yield chunk.encode("utf-8") if isinstance(chunk, str) else chunk

    def json(self) -> Any:
        if self._json_body is not None:
            return self._json_body
        return json.loads(self._body.decode("utf-8"))

    async def __aenter__(self) -> "FakeResponse":
        if self.error is not None:
            raise self.error
        return self

    async def __aexit__(self, *exc_info: Any) -> bool:
        return False


class FakeClient:
    """Minimal async client: records calls and replays a prepared response."""

    def __init__(
        self,
        response: FakeResponse | None = None,
        responses: list[FakeResponse] | None = None,
        post_error: BaseException | None = None,
    ) -> None:
        self._response = response
        self._responses = list(responses or [])
        self.post_error = post_error
        self.calls: list[dict[str, Any]] = []
        self.closed = False

    def _next(self) -> FakeResponse:
        if self._responses:
            return self._responses.pop(0)
        if self._response is None:
            raise AssertionError("FakeClient has no response prepared")
        return self._response

    def stream(self, method: str, url: str, **kwargs: Any) -> FakeResponse:
        self.calls.append({"method": method, "url": url, **kwargs})
        return self._next()

    async def post(self, url: str, **kwargs: Any) -> FakeResponse:
        self.calls.append({"method": "POST", "url": url, **kwargs})
        if self.post_error is not None:
            raise self.post_error
        return self._next()

    async def get(self, url: str, **kwargs: Any) -> FakeResponse:
        self.calls.append({"method": "GET", "url": url, **kwargs})
        return self._next()

    async def aclose(self) -> None:
        self.closed = True


def openai_sse(
    texts: Iterable[str],
    usage: dict[str, int] | None = None,
    done: bool = True,
    finish: bool = True,
) -> list[str]:
    chunks: list[str] = []
    for text in texts:
        frame = {"choices": [{"delta": {"content": text}, "finish_reason": None}]}
        chunks.append(f"data: {json.dumps(frame)}\n\n")
    if usage is not None:
        chunks.append(f"data: {json.dumps({'choices': [], 'usage': usage})}\n\n")
    if finish:
        stop = {"choices": [{"delta": {}, "finish_reason": "stop"}]}
        chunks.append(f"data: {json.dumps(stop)}\n\n")
    if done:
        chunks.append("data: [DONE]\n\n")
    return chunks


def anthropic_sse(texts: Iterable[str]) -> list[str]:
    chunks = [
        "event: message_start\n"
        f"data: {json.dumps({'type': 'message_start', 'message': {'usage': {'input_tokens': 11, 'output_tokens': 0}}})}\n\n"
    ]
    for text in texts:
        frame = {
            "type": "content_block_delta",
            "delta": {"type": "text_delta", "text": text},
        }
        chunks.append(f"event: content_block_delta\ndata: {json.dumps(frame)}\n\n")
    chunks.append(
        "event: message_delta\n"
        f"data: {json.dumps({'type': 'message_delta', 'delta': {'stop_reason': 'end_turn'}, 'usage': {'output_tokens': 7}})}\n\n"
    )
    chunks.append("event: message_stop\ndata: {\"type\": \"message_stop\"}\n\n")
    return chunks


def google_sse(texts: Iterable[str], finish_reason: str = "STOP") -> list[str]:
    chunks: list[str] = []
    for text in texts:
        frame = {"candidates": [{"content": {"parts": [{"text": text}]}}]}
        chunks.append(f"data: {json.dumps(frame)}\r\n\r\n")
    final = {
        "candidates": [{"content": {"parts": []}, "finishReason": finish_reason}],
        "usageMetadata": {"promptTokenCount": 5, "candidatesTokenCount": 9},
    }
    chunks.append(f"data: {json.dumps(final)}\r\n\r\n")
    return chunks


def parse_sse_events(raw: str) -> list[dict[str, Any]]:
    """Parse an SSE response body into a list of {event, data} dictionaries."""
    events: list[dict[str, Any]] = []
    for block in raw.split("\n\n"):
        name = None
        data_lines: list[str] = []
        for line in block.split("\n"):
            if line.startswith("event:"):
                name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if name is None and not data_lines:
            continue
        payload = json.loads("\n".join(data_lines)) if data_lines else None
        events.append({"event": name, "data": payload})
    return events
