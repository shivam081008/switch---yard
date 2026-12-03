"""Switchyard application entry point.

Serves the static frontend and the /api endpoints from one origin. There is no
session, no database and no file writes: the process is a stateless proxy plus a
handful of static files.
"""

from __future__ import annotations

import logging
import mimetypes
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .config import Settings, get_settings
from .routes import chat, enhance, health, images, provider_models, providers, summarize, test_key
from .security import BodySizeLimitMiddleware, SecurityHeadersMiddleware, build_limiter

PAGE_FILES: dict[str, str] = {
    "": "landing.html",
    "index.html": "index.html",
    "landing": "landing.html",
    "landing.html": "landing.html",
    "app": "app.html",
    "app.html": "app.html",
    "compare": "compare.html",
    "compare.html": "compare.html",
    "chats": "chats.html",
    "chats.html": "chats.html",
    "images": "images.html",
    "images.html": "images.html",
    "settings": "settings.html",
    "settings.html": "settings.html",
    "how-it-works": "how-it-works.html",
    "how-it-works.html": "how-it-works.html",
    "help": "help.html",
    "help.html": "help.html",
    "privacy": "privacy.html",
    "privacy.html": "privacy.html",
    "terms": "terms.html",
    "terms.html": "terms.html",
    "404": "404.html",
    "404.html": "404.html",
    "whats-new": "whats-new.html",
    "whats-new.html": "whats-new.html",
    "offline": "offline.html",
    "offline.html": "offline.html",
    "429": "429.html",
    "429.html": "429.html",
    "500": "500.html",
    "500.html": "500.html",
}

APP_ROUTE_ALIASES: dict[str, str] = {
    "app/chat": "index.html",
    "app/chats": "chats.html",
    "app/compare": "compare.html",
    "app/studio": "images.html",
    "app/settings": "settings.html",
}


def resolve_page(page_path: str) -> str | None:
    """Map a request path to a document, including deep links.

    /app/chat/<id> opens the chat shell, which reads the id from the address.
    /app/settings/<tab> opens the settings shell on that tab.
    """
    key = page_path.strip("/").lower()
    if key in PAGE_FILES:
        return PAGE_FILES[key]
    if key in APP_ROUTE_ALIASES:
        return APP_ROUTE_ALIASES[key]
    if key.startswith("app/chat/"):
        return "index.html"
    if key == "app/chat":
        return "index.html"
    if key.startswith("app/settings/"):
        return "settings.html"
    return None


FALLBACK_404 = (
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"
    "<title>Page not found</title></head><body>"
    "<h1>Page not found</h1><p><a href=\"/\">Back to the chat</a></p></body></html>"
)


def configure_logging(settings: Settings) -> None:
    """Application logging that never includes request headers or bodies."""
    handler = logging.StreamHandler()
    handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
    )
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(getattr(logging, settings.log_level.upper(), logging.INFO))
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("uvicorn.access").disabled = True


_PAGE_RENDER_CACHE: dict[tuple[str, str, str, str], tuple[int, str]] = {}


def render_page(settings: Settings, name: str) -> str:
    path: Path = settings.frontend_dir / name
    if not path.is_file():
        return FALLBACK_404
    # The rendered text only depends on the file, its mtime, and the three
    # settings values substituted into it. Cache on all four so an edit to
    # any frontend file (which changes asset_version) re-renders, while
    # repeat requests for an unchanged page skip the disk read entirely.
    key = (str(path), settings.asset_version, settings.site_url, settings.version)
    try:
        mtime = path.stat().st_mtime_ns
    except OSError:
        mtime = 0
    cached = _PAGE_RENDER_CACHE.get(key)
    if cached is not None and cached[0] == mtime:
        return cached[1]
    text = path.read_text(encoding="utf-8")
    rendered = (
        text.replace("ASSET_VERSION", settings.asset_version)
        .replace("SITE_URL", settings.site_url)
        .replace("APP_VERSION", settings.version)
    )
    if len(_PAGE_RENDER_CACHE) > 64:
        _PAGE_RENDER_CACHE.clear()
    _PAGE_RENDER_CACHE[key] = (mtime, rendered)
    return rendered


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings)
    limiter = build_limiter(settings)

    app = FastAPI(
        title="Switchyard",
        version=settings.version,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.limiter = limiter
    app.state.settings = settings

    def _rate_limited(request: Request, exc: RateLimitExceeded) -> Response:
        retry_after = max(1, int(settings.rate_limit_window_seconds))
        if request.url.path.startswith("/api"):
            response: Response = JSONResponse(
                {
                    "error": "rate_limited",
                    "message": "Too many requests. Wait a moment and try again.",
                },
                status_code=429,
            )
        else:
            response = HTMLResponse(render_page(settings, "429.html"), status_code=429)
        response.headers["Retry-After"] = str(retry_after)
        return response

    app.add_exception_handler(RateLimitExceeded, _rate_limited)

    @app.exception_handler(Exception)
    async def _server_error(request: Request, exc: Exception) -> Response:
        if request.url.path.startswith("/api"):
            return JSONResponse(
                {"error": "server_error", "message": "The server could not finish the request."},
                status_code=500,
            )
        return HTMLResponse(render_page(settings, "500.html"), status_code=500)

    @app.exception_handler(RequestValidationError)
    async def _validation_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details = []
        for error in exc.errors():
            details.append(
                {
                    "location": [str(part) for part in error.get("loc", [])],
                    "message": str(error.get("msg", "Invalid value")),
                }
            )
        return JSONResponse(
            {
                "error": "invalid_request",
                "message": "The request did not pass validation.",
                "details": details,
            },
            status_code=422,
        )

    # Every API route is open: the browser holds the provider key and there is
    # no session, no account and nothing stored on the server.
    app.include_router(health.router, prefix="/api")
    app.include_router(providers.router, prefix="/api")
    app.include_router(provider_models.router, prefix="/api")
    app.include_router(test_key.router, prefix="/api")
    app.include_router(chat.router, prefix="/api")
    app.include_router(images.router, prefix="/api")
    app.include_router(summarize.router, prefix="/api")
    app.include_router(enhance.router, prefix="/api")

    # GZip first in code = innermost, so SecurityHeaders (outermost) still
    # sets cache/security headers on the compressed response. Starlette
    # excludes text/event-stream by default, so chat streaming is untouched,
    # and already-compressed fonts/images are skipped too.
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.add_middleware(SlowAPIMiddleware)
    app.add_middleware(BodySizeLimitMiddleware, settings=settings)
    if settings.allowed_hosts != ("*",):
        app.add_middleware(
            TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts)
        )
    app.add_middleware(SecurityHeadersMiddleware, settings=settings)

    mimetypes.add_type("font/woff2", ".woff2")

    for name in ("css", "js", "assets", "locales", "dist"):
        directory = settings.frontend_dir / name
        if directory.is_dir():
            app.mount(f"/{name}", StaticFiles(directory=directory), name=name)

    @app.get("/favicon.ico", include_in_schema=False, response_model=None)
    async def favicon():
        icon = settings.frontend_dir / "assets" / "favicon-32.png"
        if icon.is_file():
            return FileResponse(icon, media_type="image/png")
        return JSONResponse({"error": "not_found"}, status_code=404)

    @app.get("/version.json", include_in_schema=False, response_model=None)
    async def version_info():
        return JSONResponse({"version": settings.version}, headers={"Cache-Control": "no-store"})

    @app.get("/robots.txt", include_in_schema=False, response_model=None)
    async def robots() -> PlainTextResponse:
        body = (
            "User-agent: *\n"
            "Allow: /\n"
            "Disallow: /api/\n"
            f"Sitemap: {settings.site_url}/sitemap.xml\n"
        )
        return PlainTextResponse(body)

    SITEMAP_PAGES = (
        "/",
        "/how-it-works",
        "/help",
        "/privacy",
        "/terms",
        "/whats-new",
    )

    @app.get("/sitemap.xml", include_in_schema=False, response_model=None)
    async def sitemap() -> Response:
        entries = "".join(
            f"<url><loc>{settings.site_url}{path}</loc></url>\n" for path in SITEMAP_PAGES
        )
        body = (
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            f"{entries}</urlset>\n"
        )
        return Response(body, media_type="application/xml")

    @app.get("/.well-known/security.txt", include_in_schema=False, response_model=None)
    async def security_txt() -> PlainTextResponse:
        body = (
            f"Contact: mailto:{settings.contact_email}\n"
            f"Expires: {settings.security_expires}\n"
            "Preferred-Languages: en, hi, es, fr, de, pt\n"
            f"Canonical: {settings.site_url}/.well-known/security.txt\n"
        )
        return PlainTextResponse(body)

    @app.get("/sw.js", include_in_schema=False, response_model=None)
    async def service_worker():
        path = settings.frontend_dir / "sw.js"
        if not path.is_file():
            return JSONResponse({"error": "not_found"}, status_code=404)
        return FileResponse(
            path,
            media_type="text/javascript",
            headers={"Service-Worker-Allowed": "/"},
        )

    @app.get("/manifest.webmanifest", include_in_schema=False, response_model=None)
    async def manifest():
        path = settings.frontend_dir / "manifest.webmanifest"
        if not path.is_file():
            return JSONResponse({"error": "not_found"}, status_code=404)
        return FileResponse(path, media_type="application/manifest+json")

    @app.api_route(
        "/{page_path:path}", methods=["GET", "HEAD"], include_in_schema=False
    )
    async def pages(page_path: str) -> HTMLResponse:
        if page_path == "api" or page_path.startswith("api/"):
            return JSONResponse(
                {"error": "not_found", "message": "That API route does not exist."},
                status_code=404,
            )
        key = page_path.strip("/").lower()
        filename = resolve_page(key)
        if filename is None:
            return HTMLResponse(
                render_page(settings, "404.html"), status_code=404
            )
        status_code = 404 if key in {"404", "404.html"} else 200
        return HTMLResponse(render_page(settings, filename), status_code=status_code)

    return app


app = create_app()
