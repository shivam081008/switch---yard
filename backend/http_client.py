"""HTTP client factory for upstream calls.

Kept in its own module so tests can replace the factory and never touch a real
provider. Responses are never followed through redirects.
"""

from __future__ import annotations

import httpx

from .config import Settings

USER_AGENT = "Switchyard/1.0 (+server side proxy)"


def build_client(settings: Settings) -> httpx.AsyncClient:
    timeout = httpx.Timeout(
        settings.upstream_timeout_seconds,
        connect=settings.connect_timeout_seconds,
    )
    return httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=False,
        headers={"User-Agent": USER_AGENT},
    )
