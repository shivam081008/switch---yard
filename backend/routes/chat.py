"""Streaming chat route."""

from __future__ import annotations

import json
from typing import AsyncIterator

from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse, StreamingResponse

from ..config import get_settings
from ..providers.base import UpstreamFailure
from ..providers.registry import get_adapter
from ..schemas import ChatRequest
from ..services import stream_chat

router = APIRouter(tags=["chat"])

STREAM_HEADERS = {
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}


def format_event(event: dict) -> str:
    name = str(event.get("type", "message"))
    payload = {key: value for key, value in event.items() if key != "type"}
    return f"event: {name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


@router.post("/chat/stream", response_model=None)
async def chat_stream(
    request: Request,
    body: ChatRequest,
    x_provider_key: str = Header(default="", alias="X-Provider-Key"),
):
    settings = get_settings()
    try:
        adapter = get_adapter(body.provider)
    except UpstreamFailure as exc:
        return JSONResponse(
            {"error": "unknown_provider", "message": exc.message},
            status_code=400,
        )

    messages = [message.model_dump() for message in body.messages]
    has_key = bool(x_provider_key.strip())

    async def event_stream() -> AsyncIterator[str]:
        if not has_key:
            failure = UpstreamFailure(
                "key_rejected",
                "No API key is configured for this provider.",
            )
            yield format_event({"type": "error", **failure.to_event()})
            return
        try:
            async for event in stream_chat(
                settings,
                adapter,
                model=body.model,
                messages=messages,
                system=body.system,
                temperature=body.temperature,
                max_tokens=body.max_tokens,
                key=x_provider_key,
                base_url=body.base_url,
            ):
                yield format_event(event)
        except UpstreamFailure as exc:
            yield format_event({"type": "error", **exc.to_event()})
        except Exception:
            yield format_event(
                {
                    "type": "error",
                    "kind": "switch",
                    "message": "The provider call failed. Try another model.",
                }
            )

    return StreamingResponse(
        event_stream(), media_type="text/event-stream", headers=STREAM_HEADERS
    )
