"""Image generation orchestration.

The backend relays one image request and returns the bytes to the browser. It
never writes an image, a prompt or a key to disk, and it never returns a
provider URL the browser would have to load: URL results are fetched here under
the same outbound policy as the custom chat endpoint, then size checked and
type checked from their leading bytes.
"""

from __future__ import annotations

import asyncio
import base64
import ipaddress
from dataclasses import replace
from typing import Any, Mapping

import httpx

from . import http_client
from .config import Settings
from .image_providers.base import MAX_IMAGES, ImageAdapter, ImageRequest, RawImage
from .providers.base import (
    UpstreamFailure,
    classify_exception,
    classify_status,
    usage_from_headers,
)
from .security import BlockedURLError, is_blocked_address, validate_outbound_url

MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_TOTAL_BYTES = 24 * 1024 * 1024
ALLOWED_MIME = ("image/png", "image/jpeg", "image/webp")
ACCEPT_IMAGES = "image/png,image/jpeg,image/webp"


def sniff_image(data: bytes) -> str | None:
    """Identify PNG, JPEG and WebP from the first bytes only."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def looks_like_svg(data: bytes) -> bool:
    head = data[:512].lstrip().lower()
    return head.startswith(b"<svg") or head.startswith(b"<?xml") or b"<svg" in head


def image_dimensions(data: bytes, mime: str) -> tuple[int | None, int | None]:
    """Read width and height from PNG, JPEG or WebP bytes."""
    try:
        if mime == "image/png" and len(data) >= 24:
            return (
                int.from_bytes(data[16:20], "big"),
                int.from_bytes(data[20:24], "big"),
            )
        if mime == "image/jpeg":
            index = 2
            while index + 9 < len(data):
                if data[index] != 0xFF:
                    index += 1
                    continue
                marker = data[index + 1]
                if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
                    index += 2
                    continue
                length = int.from_bytes(data[index + 2 : index + 4], "big")
                if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                    height = int.from_bytes(data[index + 5 : index + 7], "big")
                    width = int.from_bytes(data[index + 7 : index + 9], "big")
                    return width, height
                index += 2 + max(2, length)
            return None, None
        if mime == "image/webp" and len(data) >= 30:
            chunk = data[12:16]
            if chunk == b"VP8X":
                width = 1 + int.from_bytes(data[24:27], "little")
                height = 1 + int.from_bytes(data[27:30], "little")
                return width, height
            if chunk == b"VP8L" and len(data) >= 25:
                bits = int.from_bytes(data[21:25], "little")
                return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
            if chunk == b"VP8 " and len(data) >= 30:
                width = int.from_bytes(data[26:28], "little") & 0x3FFF
                height = int.from_bytes(data[28:30], "little") & 0x3FFF
                return width, height
    except (IndexError, ValueError):
        pass
    return None, None


def validate_image_bytes(data: bytes, declared_mime: str | None = None) -> tuple[str, int, int]:
    """Enforce the file type, reject spoofed types and SVG, and size check."""
    if not data:
        raise UpstreamFailure("request_error", "The provider returned an empty image.")
    if len(data) > MAX_IMAGE_BYTES:
        raise UpstreamFailure(
            "request_error", "The generated image is larger than the accepted size."
        )
    if looks_like_svg(data):
        raise UpstreamFailure(
            "request_error", "SVG images are not accepted from providers."
        )
    sniffed = sniff_image(data)
    if sniffed not in ALLOWED_MIME:
        raise UpstreamFailure(
            "request_error", "The provider returned a file type that is not accepted."
        )
    if declared_mime:
        declared = declared_mime.split(";")[0].strip().lower()
        if declared == "image/jpg":
            declared = "image/jpeg"
        if declared.startswith("image/") and declared != sniffed:
            raise UpstreamFailure(
                "request_error",
                "The provider image type did not match its content.",
            )
    width, height = image_dimensions(data, sniffed)
    return sniffed, width or 0, height or 0


def _pinned_url(raw_url: str) -> tuple[str, dict[str, str], dict[str, str]]:
    try:
        target = validate_outbound_url(raw_url)
    except BlockedURLError as exc:
        raise UpstreamFailure("request_error", str(exc)) from exc
    return target.url, {"Host": target.host_header}, target.request_extensions()


async def fetch_image(
    settings: Settings,
    client: httpx.AsyncClient,
    raw_url: str,
) -> tuple[bytes, str]:
    """Download one provider image under the outbound URL policy."""
    url, host_header, extensions = _pinned_url(raw_url)
    headers = {"Accept": ACCEPT_IMAGES, "User-Agent": http_client.USER_AGENT, **host_header}
    try:
        response = await client.get(url, headers=headers, extensions=extensions)
    except httpx.HTTPError as exc:
        raise classify_exception(exc) from exc

    if response.status_code in (301, 302, 303, 307, 308):
        raise UpstreamFailure(
            "request_error", "The image address redirected, which is not followed."
        )
    if response.status_code >= 300:
        raw = await response.aread()
        raise classify_status(
            response.status_code, raw[:2000].decode("utf-8", "replace")
        )
    declared = str(response.headers.get("content-type") or "")
    if "image/svg" in declared.lower():
        raise UpstreamFailure("request_error", "SVG images are not accepted.")
    declared_length = response.headers.get("content-length")
    if declared_length is not None:
        try:
            if int(declared_length) > MAX_IMAGE_BYTES:
                raise UpstreamFailure(
                    "request_error", "The generated image is larger than the accepted size."
                )
        except ValueError:
            pass
    data = await response.aread()
    mime, _, _ = validate_image_bytes(data, declared or None)
    return data, mime


def _prepare_target(
    adapter: ImageAdapter, model: str, base_url: str | None
) -> tuple[str, dict[str, str], dict[str, str]]:
    if adapter.spec.requires_base_url:
        if not base_url:
            raise UpstreamFailure("request_error", "The custom endpoint needs a base URL.")
        url, host_header, extensions = _pinned_url(base_url)
        return adapter.endpoint(model, url), host_header, extensions
    return adapter.endpoint(model, None), {}, {}


def _retry_after(response: Any) -> int | None:
    raw = getattr(response, "headers", {}).get("retry-after")
    if raw is None:
        return None
    try:
        return max(0, int(float(str(raw).strip())))
    except (TypeError, ValueError):
        return None


def _form_fields(payload: Mapping[str, Any]) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    for key, value in payload.items():
        if value is None or isinstance(value, bool):
            continue
        fields[key] = (None, str(value))
    return fields


def _usage_dict(adapter: ImageAdapter, headers: Mapping[str, str]) -> dict[str, Any] | None:
    window = usage_from_headers(headers)
    if window is None:
        return None
    data = window.public_dict()
    data["unit"] = "images"
    return data


async def _generate_once(
    client: Any,
    adapter: ImageAdapter,
    request: ImageRequest,
    url: str,
    headers: dict[str, str],
    extensions: Mapping[str, Any],
) -> tuple[list[RawImage], dict[str, Any] | None]:
    """One provider call, including polling for async adapters."""
    payload = adapter.payload(request)
    kwargs: dict[str, Any] = {"headers": headers, "extensions": extensions}
    if adapter.multipart:
        kwargs["files"] = _form_fields(payload)
    else:
        kwargs["json"] = payload
    try:
        response = await client.post(url, **kwargs)
    except httpx.HTTPError as exc:
        raise classify_exception(exc) from exc

    if response.status_code >= 300:
        raw = await response.aread()
        raise classify_status(
            response.status_code,
            raw[:4000].decode("utf-8", "replace"),
            _retry_after(response),
        )
    usage = _usage_dict(adapter, response.headers)
    body = response.json()
    if not isinstance(body, dict):
        raise UpstreamFailure(
            "request_error", "The provider sent a response that could not be read."
        )
    error = body.get("error")
    if error:
        message = ""
        if isinstance(error, Mapping):
            message = str(error.get("message") or error.get("code") or "")
        elif isinstance(error, str):
            message = error
        failure = classify_status(400, message)
        raise failure

    if adapter.async_result:
        images = adapter.parse_poll(body)
        polling = adapter.polling_url(body)
        polls = 0
        while images is None and polls < adapter.poll_attempts:
            if not polling:
                raise UpstreamFailure(
                    "request_error", "The provider did not return a result address."
                )
            poll_url, poll_host, poll_extensions = _pinned_url(polling)
            await asyncio.sleep(adapter.poll_delay_seconds)
            try:
                polled = await client.get(
                    poll_url,
                    headers={**poll_host, "Accept": "application/json"},
                    extensions=poll_extensions,
                )
            except httpx.HTTPError as exc:
                raise classify_exception(exc) from exc
            if polled.status_code >= 300:
                raise classify_status(polled.status_code, "")
            body = polled.json()
            if not isinstance(body, dict):
                raise UpstreamFailure(
                    "request_error", "The provider sent a result that could not be read."
                )
            images = adapter.parse_poll(body)
            polls += 1
        if images is None:
            raise UpstreamFailure(
                "request_error", "The provider did not finish the image in time."
            )
    else:
        images = adapter.parse(body)
    if not images:
        raise UpstreamFailure("request_error", "The provider returned no image.")
    return images, usage


async def generate_images(
    settings: Settings,
    adapter: ImageAdapter,
    request: ImageRequest,
    *,
    key: str,
) -> dict[str, Any]:
    """Run the image request and return normalised, browser safe results.

    Adapters that return one image per call are called once per requested
    image; the rest receive the count in a single call.
    """
    if not key or not key.strip():
        raise UpstreamFailure("key_rejected", "No API key was sent with this request.")
    if not request.model.strip():
        raise UpstreamFailure("request_error", "An image model name is required.")

    url, host_header, extensions = _prepare_target(adapter, request.model, request.base_url)
    headers = adapter.headers(key.strip())
    headers.update(host_header)
    wanted = max(1, min(MAX_IMAGES, request.count))
    repetitions = wanted if adapter.one_image_per_call else 1
    client = http_client.build_client(settings)
    try:
        images: list[RawImage] = []
        usage = None
        for index in range(repetitions):
            call_request = request
            if adapter.one_image_per_call and request.seed is not None:
                # One seed per image, or every repeat would be identical.
                call_request = replace(request, seed=request.seed + index)
            call_images, usage = await _generate_once(
                client, adapter, call_request, url, headers, extensions
            )
            images.extend(call_images)
    finally:
        closer = getattr(client, "aclose", None)
        if closer is not None:
            await closer()

    if not images:
        raise UpstreamFailure("request_error", "The provider returned no image.")

    results: list[dict[str, Any]] = []
    total = 0
    for raw in images:
        data: bytes | None = raw.data
        declared = raw.mime
        if data is None and raw.url:
            data, declared = await _download(settings, raw.url)
        if data is None:
            continue
        mime, width, height = validate_image_bytes(data, declared)
        total += len(data)
        if total > MAX_TOTAL_BYTES:
            raise UpstreamFailure(
                "request_error", "The generated images are larger than the accepted size."
            )
        results.append(
            {
                "data": base64.b64encode(data).decode("ascii"),
                "mime": mime,
                "width": width,
                "height": height,
                "seed": raw.seed,
                "revisedPrompt": raw.revised_prompt,
            }
        )

    if not results:
        raise UpstreamFailure("request_error", "The provider returned no usable image.")
    return {
        "provider": adapter.spec.id,
        "model": request.model,
        "images": results,
        "usage": usage,
    }


async def _download(settings: Settings, raw_url: str) -> tuple[bytes, str]:
    """Download one image with a client that is always closed."""
    client = http_client.build_client(settings)
    try:
        return await fetch_image(settings, client, raw_url)
    finally:
        closer = getattr(client, "aclose", None)
        if closer is not None:
            await closer()


async def test_image_key(
    settings: Settings,
    adapter: ImageAdapter,
    *,
    key: str,
    model: str,
    base_url: str | None = None,
    confirm: bool = False,
) -> dict[str, str]:
    """Check an image key. A real check costs one image, so it needs consent."""
    if not key or not key.strip():
        return {"status": "invalid", "message": "No API key was entered."}
    if not model.strip():
        return {"status": "error", "message": "Enter an image model name first."}
    if not confirm:
        return {
            "status": "cost",
            "message": (
                "Testing an image key sends one small image and may use provider "
                "credits. Confirm to continue."
            ),
        }
    request = ImageRequest(model=model, prompt="A plain grey square.", count=1)
    try:
        result = await generate_images(
            settings, adapter, adapter.test_request(request), key=key
        )
    except UpstreamFailure as exc:
        if exc.kind == "key_rejected":
            return {"status": "invalid", "message": "The provider rejected this key."}
        if exc.kind == "content_policy":
            return {"status": "error", "message": exc.message}
        return {"status": "error", "message": exc.message}
    except Exception:
        return {"status": "error", "message": "The image endpoint could not be reached."}
    if result.get("images"):
        return {"status": "valid", "message": "The provider accepted this key."}
    return {"status": "error", "message": "The provider returned no image."}


def is_public_image_host(raw_url: str) -> bool:
    """Small helper used by tests to assert the URL policy is applied."""
    try:
        target = validate_outbound_url(raw_url)
    except BlockedURLError:
        return False
    try:
        return not is_blocked_address(ipaddress.ip_address(target.address))
    except ValueError:
        return False
