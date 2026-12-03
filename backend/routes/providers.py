"""Provider catalog route. Static data only, no secrets."""

from __future__ import annotations

from fastapi import APIRouter

from ..providers.registry import provider_list
from ..schemas import ProviderInfo, ProvidersResponse

router = APIRouter(tags=["providers"])


@router.get("/providers", response_model=ProvidersResponse)
async def providers() -> ProvidersResponse:
    return ProvidersResponse(
        providers=[ProviderInfo(**item) for item in provider_list()]
    )
