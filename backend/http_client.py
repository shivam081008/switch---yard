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
    # trust_env=False: never route upstream calls through ambient
    # HTTP_PROXY/HTTPS_PROXY/NO_PROXY settings. The SSRF protections pin
    # each request to a resolved public address (see security.py); a proxy
    # would do its own DNS/connect and silently defeat that pinning. It
    # also avoids an httpx crash: a bracketed IPv6 literal in NO_PROXY
    # (e.g. "[::1]") is turned into the mount pattern "all://*[::1]",
    # which httpx cannot parse and raises InvalidURL on construction.
    return httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=False,
        trust_env=False,
        headers={"User-Agent": USER_AGENT},
    )
