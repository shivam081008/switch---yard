"""Provider model list route. The key is used once and never stored."""

from __future__ import annotations

from fastapi import APIRouter, Header

from ..config import get_settings
from ..providers.base import UpstreamFailure
from ..providers.registry import get_adapter
from ..schemas import ProviderModelsRequest, ProviderModelsResponse
from ..services import list_provider_models as run_list_provider_models

router = APIRouter(tags=["keys"])


@router.post("/provider-models", response_model=ProviderModelsResponse)
async def provider_models(
    body: ProviderModelsRequest,
    x_provider_key: str = Header(default="", alias="X-Provider-Key"),
) -> ProviderModelsResponse:
    try:
        adapter = get_adapter(body.provider)
    except UpstreamFailure as exc:
        return ProviderModelsResponse(
            status="error", models=[], suggested=None, message=exc.message
        )
    result = await run_list_provider_models(
        get_settings(),
        adapter,
        key=x_provider_key,
        base_url=body.base_url,
        kind=body.kind,
    )
    return ProviderModelsResponse(**result)
