"""Image generation routes.

Prompts and image bytes pass through in one request and are not stored. Errors
are mapped to plain messages, and a content policy refusal is never treated as
a reason to switch models.
"""

from __future__ import annotations

from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse

from ..config import get_settings
from ..image_providers import get_image_adapter, image_provider_list
from ..image_providers.base import ImageRequest
from ..images import generate_images, test_image_key
from ..providers.base import UpstreamFailure
from ..schemas import (
    ImageGenerateRequest,
    ImageTestRequest,
    ImageTestResponse,
)

router = APIRouter(tags=["images"])

ERROR_STATUS = {
    "key_rejected": 401,
    "content_policy": 422,
    "switch": 502,
    "request_error": 400,
}


def _error_response(exc: UpstreamFailure) -> JSONResponse:
    response = JSONResponse(
        {"error": exc.kind, "kind": exc.kind, "message": exc.message},
        status_code=ERROR_STATUS.get(exc.kind, 400),
    )
    if exc.retry_after_seconds:
        response.headers["Retry-After"] = str(max(1, exc.retry_after_seconds))
    return response


@router.get("/image/providers", response_model=None)
async def image_providers() -> JSONResponse:
    return JSONResponse({"providers": image_provider_list()})


@router.post("/image/generate", response_model=None)
async def image_generate(
    request: Request,
    body: ImageGenerateRequest,
    x_provider_key: str = Header(default="", alias="X-Provider-Key"),
) -> JSONResponse:
    try:
        adapter = get_image_adapter(body.provider)
    except UpstreamFailure as exc:
        return _error_response(exc)
    image_request = ImageRequest(
        model=body.model.strip(),
        prompt=body.prompt.strip(),
        negative_prompt=(body.negative_prompt or "").strip() or None,
        size=body.size,
        aspect_ratio=body.aspect_ratio,
        count=body.count,
        seed=body.seed,
        options=body.options.model_dump() if body.options else None,
        base_url=body.base_url,
    )
    try:
        result = await generate_images(
            get_settings(), adapter, image_request, key=x_provider_key
        )
    except UpstreamFailure as exc:
        return _error_response(exc)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.post("/image/test", response_model=ImageTestResponse)
async def image_test(
    body: ImageTestRequest,
    x_provider_key: str = Header(default="", alias="X-Provider-Key"),
) -> ImageTestResponse:
    try:
        adapter = get_image_adapter(body.provider)
    except UpstreamFailure as exc:
        return ImageTestResponse(status="error", message=exc.message)
    result = await test_image_key(
        get_settings(),
        adapter,
        key=x_provider_key,
        model=body.model,
        base_url=body.base_url,
        confirm=body.confirm,
    )
    return ImageTestResponse(**result)
