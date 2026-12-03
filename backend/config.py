"""Runtime settings for the Switchyard backend.

Every value is read from the environment. Nothing configured here is secret.
The application never writes configuration or request data to disk.
"""

from __future__ import annotations

import hashlib
import os
import re
import time
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"


def app_version(directory: Path = FRONTEND_DIR) -> str:
    """Read the single version constant from frontend/js/version.js."""
    path = directory / "js" / "version.js"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return "0.0.0"
    match = re.search(r'APP_VERSION\s*=\s*"([^"]+)"', text)
    return match.group(1) if match else "0.0.0"


def _load_dotenv() -> None:
    """Read an optional .env file. Existing environment values win."""
    try:
        from dotenv import load_dotenv
    except ImportError:  # pragma: no cover - only when the package is absent
        return
    load_dotenv(BASE_DIR / ".env", override=False)


_load_dotenv()


def _env(name: str, default: str) -> str:
    value = os.environ.get(name)
    if value is None or value.strip() == "":
        return default
    return value.strip()


def _env_int(name: str, default: int) -> int:
    try:
        return int(_env(name, str(default)))
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    try:
        return float(_env(name, str(default)))
    except ValueError:
        return default


def _default_environment() -> str:
    """Vercel sets VERCEL for every deployment, where the app is served over https."""
    return "production" if os.environ.get("VERCEL") else "development"


def _default_site_url() -> str:
    """Public origin for links. On Vercel the platform reports its own origin."""
    host = _env("VERCEL_PROJECT_PRODUCTION_URL", "") or _env("VERCEL_URL", "")
    if not host:
        return "http://127.0.0.1:8000"
    host = host.strip().rstrip("/")
    if host.startswith(("http://", "https://")):
        return host
    return f"https://{host}"


def _compute_asset_version(directory: Path) -> str:
    """Build a short content fingerprint so static assets can be cached hard."""
    if not directory.is_dir():
        return "dev"
    digest = hashlib.sha256()
    for path in sorted(directory.rglob("*")):
        if not path.is_file():
            continue
        if "tests" in path.relative_to(directory).parts:
            continue
        digest.update(path.relative_to(directory).as_posix().encode("utf-8"))
        stat = path.stat()
        digest.update(str(stat.st_size).encode("utf-8"))
        digest.update(str(int(stat.st_mtime_ns)).encode("utf-8"))
    return digest.hexdigest()[:10]


_ASSET_CACHE: dict[str, float | str | None] = {"value": None, "expires": 0.0}


def current_asset_version(directory: Path) -> str:
    """Fingerprint that refreshes within a second, so edits show up in dev."""
    now = time.monotonic()
    cached = _ASSET_CACHE["value"]
    if cached is None or now > float(_ASSET_CACHE["expires"] or 0.0):
        _ASSET_CACHE["value"] = _compute_asset_version(directory)
        _ASSET_CACHE["expires"] = now + 1.0
    return str(_ASSET_CACHE["value"])


@dataclass(frozen=True)
class Settings:
    environment: str
    log_level: str
    allowed_hosts: tuple[str, ...]
    rate_limit_requests: int
    rate_limit_window_seconds: int
    upstream_timeout_seconds: float
    connect_timeout_seconds: float
    max_request_bytes: int
    max_messages: int
    max_message_chars: int
    max_total_chars: int
    frontend_dir: Path
    site_url: str
    contact_email: str
    security_expires: str

    @property
    def asset_version(self) -> str:
        return current_asset_version(self.frontend_dir)

    @property
    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}

    @property
    def version(self) -> str:
        return app_version(self.frontend_dir)


def load_settings() -> Settings:
    hosts = tuple(
        part.strip()
        for part in _env("SWITCHYARD_ALLOWED_HOSTS", "*").split(",")
        if part.strip()
    )
    return Settings(
        environment=_env("SWITCHYARD_ENV", _default_environment()),
        log_level=_env("SWITCHYARD_LOG_LEVEL", "info").lower(),
        allowed_hosts=hosts or ("*",),
        rate_limit_requests=max(1, _env_int("SWITCHYARD_RATE_LIMIT_REQUESTS", 30)),
        rate_limit_window_seconds=max(1, _env_int("SWITCHYARD_RATE_LIMIT_WINDOW_SECONDS", 60)),
        upstream_timeout_seconds=max(1.0, _env_float("SWITCHYARD_UPSTREAM_TIMEOUT_SECONDS", 60.0)),
        connect_timeout_seconds=max(1.0, _env_float("SWITCHYARD_CONNECT_TIMEOUT_SECONDS", 10.0)),
        max_request_bytes=max(1024, _env_int("SWITCHYARD_MAX_REQUEST_BYTES", 1_000_000)),
        max_messages=max(1, _env_int("SWITCHYARD_MAX_MESSAGES", 200)),
        max_message_chars=max(100, _env_int("SWITCHYARD_MAX_MESSAGE_CHARS", 32_000)),
        max_total_chars=max(1000, _env_int("SWITCHYARD_MAX_TOTAL_CHARS", 400_000)),
        frontend_dir=FRONTEND_DIR,
        site_url=_env("SWITCHYARD_SITE_URL", _default_site_url()).rstrip("/"),
        contact_email=_env("SWITCHYARD_CONTACT_EMAIL", "[CONTACT_EMAIL]"),
        security_expires=_env("SWITCHYARD_SECURITY_EXPIRES", "2028-12-31T00:00:00.000Z"),
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return load_settings()
