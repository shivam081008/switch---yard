"""Key test route."""

from __future__ import annotations

from fastapi import APIRouter, Header

from ..config import get_settings
from ..providers.base import UpstreamFailure
from ..providers.registry import get_adapter
from ..schemas import TestKeyRequest, TestKeyResponse
from ..services import test_key as run_test_key

router = APIRouter(tags=["keys"])


@router.post("/test-key", response_model=TestKeyResponse)
async def test_key(
    body: TestKeyRequest,
    x_provider_key: str = Header(default="", alias="X-Provider-Key"),
) -> TestKeyResponse:
    try:
        adapter = get_adapter(body.provider)
    except UpstreamFailure as exc:
        return TestKeyResponse(status="error", message=exc.message)
    result = await run_test_key(
        get_settings(),
        adapter,
        key=x_provider_key,
        model=body.model,
        base_url=body.base_url,
    )
    return TestKeyResponse(**result)
