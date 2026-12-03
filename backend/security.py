"""Security helpers: response headers, request limits, rate limiting, SSRF checks.

The outbound URL policy is deliberately strict. Switchyard only talks to the
fixed provider hosts plus an https endpoint the user typed in, and that typed
endpoint has to resolve to a public address. The resolved address is pinned for
the connection so a name that changes between the check and the connect cannot
be used to reach a private network.
"""

from __future__ import annotations

import ipaddress
import socket
from dataclasses import dataclass
from typing import Callable, Iterable
from urllib.parse import urlsplit, urlunsplit

from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import Settings

CSP_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self'; "
    "img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; "
    "object-src 'none'; base-uri 'self'; form-action 'self'; "
    "frame-ancestors 'none'; manifest-src 'self'; worker-src 'self'"
)

def build_csp(settings: Settings) -> str:
    """One self-hosted policy for every response. Nothing external is reached."""
    return CSP_POLICY


PERMISSIONS_POLICY = (
    "accelerometer=(), autoplay=(), camera=(), display-capture=(), "
    "encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), "
    "microphone=(), midi=(), payment=(), usb=()"
)


def security_headers(settings: Settings) -> dict[str, str]:
    headers = {
        "Content-Security-Policy": build_csp(settings),
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": PERMISSIONS_POLICY,
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Frame-Options": "DENY",
    }
    if settings.is_production:
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return headers


def cache_control_for(path: str, query: str, settings: Settings) -> str:
    if path in ("/sw.js", "/manifest.webmanifest"):
        return "no-cache"
    if path.startswith(("/css/", "/js/", "/dist/", "/assets/")):
        if f"v={settings.asset_version}" in query:
            return "public, max-age=31536000, immutable"
        if path.startswith("/js/"):
            # Module imports carry no version query, so they must revalidate to
            # avoid mixing old and new modules after an update.
            return "no-cache"
        return "public, max-age=300"
    if path.startswith("/api/"):
        return "no-store"
    return "no-cache"


class SecurityHeadersMiddleware:
    """Attach hardening headers and cache policy to every HTTP response."""

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.settings = settings
        self.headers = security_headers(settings)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        query = scope.get("query_string", b"").decode("latin-1")

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in self.headers.items():
                    headers[name] = value
                headers["Cache-Control"] = cache_control_for(path, query, self.settings)
            await send(message)

        await self.app(scope, receive, send_wrapper)


class PayloadTooLarge(Exception):
    """Raised when a request body grows past the configured limit."""


class BodySizeLimitMiddleware:
    """Reject oversized request bodies before they reach a route."""

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.limit = settings.max_request_bytes

    def _too_large_response(self) -> JSONResponse:
        return JSONResponse(
            {"error": "request_too_large", "message": "The request body is too large."},
            status_code=413,
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        declared = headers.get("content-length")
        if declared is not None:
            try:
                if int(declared) > self.limit:
                    await self._too_large_response()(scope, receive, send)
                    return
            except ValueError:
                await JSONResponse(
                    {"error": "bad_request", "message": "Content-Length is not a number."},
                    status_code=400,
                )(scope, receive, send)
                return

        received = 0
        started = False

        async def counting_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.limit:
                    raise PayloadTooLarge
            return message

        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, counting_receive, tracking_send)
        except PayloadTooLarge:
            if not started:
                await self._too_large_response()(scope, receive, send)


def build_limiter(settings: Settings) -> Limiter:
    window = settings.rate_limit_window_seconds
    return Limiter(
        key_func=get_remote_address,
        default_limits=[f"{settings.rate_limit_requests}/{window} seconds"],
        storage_uri="memory://",
        strategy="fixed-window",
    )


class BlockedURLError(ValueError):
    """Raised when an outbound endpoint fails the URL policy."""


Resolver = Callable[[str], list[str]]

BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "metadata",
    "metadata.google.internal",
    "instance-data",
}

BLOCKED_HOST_SUFFIXES = (
    ".localhost",
    ".local",
    ".internal",
    ".home.arpa",
    ".lan",
    ".intranet",
)

EXTRA_BLOCKED_NETWORKS = (
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("192.0.0.0/24"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("64:ff9b::/96"),
    ipaddress.ip_network("2001:db8::/32"),
)


def is_blocked_address(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return is_blocked_address(address.ipv4_mapped)
        if address.sixtofour is not None:
            return is_blocked_address(address.sixtofour)
        teredo = address.teredo
        if teredo is not None and is_blocked_address(teredo[1]):
            return True
    if (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_multicast
        or address.is_reserved
        or address.is_unspecified
    ):
        return True
    for network in EXTRA_BLOCKED_NETWORKS:
        if address.version == network.version and address in network:
            return True
    return False


def default_resolver(host: str) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise BlockedURLError("The endpoint host name could not be resolved.") from exc
    addresses: list[str] = []
    for info in infos:
        address = info[4][0]
        if address not in addresses:
            addresses.append(address)
    return addresses


@dataclass(frozen=True)
class PinnedTarget:
    """A validated outbound target with the connection pinned to one address."""

    url: str
    hostname: str
    address: str
    host_header: str
    port: int
    extensions: dict[str, str]

    def request_extensions(self) -> dict[str, str]:
        return {"sni_hostname": self.hostname}


def _format_host(address: str) -> str:
    if ":" in address:
        return f"[{address}]"
    return address


def validate_outbound_url(
    raw_url: str, resolver: Resolver | None = None
) -> PinnedTarget:
    """Validate a user supplied endpoint and pin it to a public address."""
    resolve = resolver or default_resolver
    if not isinstance(raw_url, str) or not raw_url.strip():
        raise BlockedURLError("The custom endpoint URL is empty.")
    candidate = raw_url.strip()
    if len(candidate) > 2048:
        raise BlockedURLError("The custom endpoint URL is too long.")

    parts = urlsplit(candidate)
    if parts.scheme.lower() != "https":
        raise BlockedURLError("The custom endpoint must use https.")
    if parts.username or parts.password or "@" in parts.netloc:
        raise BlockedURLError("The custom endpoint must not contain login details.")
    if not parts.hostname:
        raise BlockedURLError("The custom endpoint has no host name.")
    try:
        port = parts.port or 443
    except ValueError as exc:
        raise BlockedURLError("The custom endpoint has an invalid port.") from exc

    hostname = parts.hostname.strip().lower().rstrip(".")
    if not hostname:
        raise BlockedURLError("The custom endpoint has no host name.")
    if hostname in BLOCKED_HOSTNAMES or hostname.endswith(BLOCKED_HOST_SUFFIXES):
        raise BlockedURLError("The custom endpoint points at a local address.")

    try:
        literal = ipaddress.ip_address(hostname)
    except ValueError:
        literal = None

    if literal is not None:
        addresses = [str(literal)]
    else:
        addresses = resolve(hostname)
        if not addresses:
            raise BlockedURLError("The endpoint host name could not be resolved.")

    for raw_address in addresses:
        try:
            address = ipaddress.ip_address(raw_address)
        except ValueError as exc:
            raise BlockedURLError("The endpoint resolved to an invalid address.") from exc
        if is_blocked_address(address):
            raise BlockedURLError(
                "The custom endpoint resolves to a private or reserved address."
            )

    pinned = addresses[0]
    host_header = hostname if port == 443 else f"{hostname}:{port}"
    netloc = _format_host(pinned)
    if port != 443:
        netloc = f"{netloc}:{port}"
    pinned_url = urlunsplit((parts.scheme.lower(), netloc, parts.path or "/", parts.query, ""))
    return PinnedTarget(
        url=pinned_url,
        hostname=hostname,
        address=pinned,
        host_header=host_header,
        port=port,
        extensions={"sni_hostname": hostname},
    )


def build_rate_limited_response(retry_after: int) -> JSONResponse:
    response = JSONResponse(
        {"error": "rate_limited", "message": "Too many requests. Wait a moment and try again."},
        status_code=429,
    )
    response.headers["Retry-After"] = str(max(1, retry_after))
    return response


def public_ip_list(addresses: Iterable[str]) -> list[str]:
    """Return the addresses that pass the outbound policy, used by tests."""
    kept: list[str] = []
    for raw in addresses:
        try:
            if not is_blocked_address(ipaddress.ip_address(raw)):
                kept.append(raw)
        except ValueError:
            continue
    return kept
