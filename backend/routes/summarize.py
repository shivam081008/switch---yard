"""Summarization route used when a conversation has to be trimmed."""

from __future__ import annotations

from fastapi import APIRouter, Header
from fastapi.responses import JSONResponse

from ..config import get_settings
from ..providers.base import UpstreamFailure
from ..providers.registry import get_adapter
from ..schemas import SummarizeRequest, SummarizeResponse
from ..services import summarize

router = APIRouter(tags=["summarize"])


@router.post("/summarize", response_model=None)
async def summarize_route(
    body: SummarizeRequest,
    x_provider_key: str = Header(default="", alias="X-Provider-Key"),
):
    try:
        adapter = get_adapter(body.provider)
    except UpstreamFailure as exc:
        return JSONResponse(
            {"error": "unknown_provider", "message": exc.message}, status_code=400
        )
    try:
        result = await summarize(
            get_settings(),
            adapter,
            key=x_provider_key,
            model=body.model,
            messages=[message.model_dump() for message in body.messages],
            max_tokens=body.max_tokens,
            base_url=body.base_url,
        )
    except UpstreamFailure as exc:
        return JSONResponse(
            {
                "error": "summary_failed",
                "kind": exc.kind,
                "message": exc.message,
            },
            status_code=502 if exc.kind == "switch" else 400,
        )
    return SummarizeResponse(summary=result["summary"])
