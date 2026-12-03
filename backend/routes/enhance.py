"""Draft prompt rewriting route.

The draft is processed in memory for one upstream call and never stored or
logged, exactly like the chat routes.
"""

from __future__ import annotations

from fastapi import APIRouter, Header
from fastapi.responses import JSONResponse

from ..config import get_settings
from ..providers.base import UpstreamFailure
from ..providers.registry import get_adapter
from ..schemas import EnhanceRequest, EnhanceResponse
from ..services import enhance

router = APIRouter(tags=["enhance"])


@router.post("/enhance", response_model=None)
async def enhance_route(
    body: EnhanceRequest,
    x_provider_key: str = Header(default="", alias="X-Provider-Key"),
):
    try:
        adapter = get_adapter(body.provider)
    except UpstreamFailure as exc:
        return JSONResponse(
            {"error": "unknown_provider", "message": exc.message}, status_code=400
        )
    try:
        result = await enhance(
            get_settings(),
            adapter,
            key=x_provider_key,
            model=body.model,
            text=body.text,
            mode=body.mode,
            base_url=body.base_url,
        )
    except UpstreamFailure as exc:
        return JSONResponse(
            {
                "error": "enhance_failed",
                "kind": exc.kind,
                "message": exc.message,
            },
            status_code=502 if exc.kind == "switch" else 400,
        )
    return EnhanceResponse(prompt=result["prompt"])
