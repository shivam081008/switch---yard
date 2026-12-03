"""Google image generation adapter.

Google exposes two shapes under one key: Imagen models take `:predict` with an
instance and return base64 predictions, Gemini image models take
`:generateContent` and return inline image parts. Both are normalised here.
"""

from __future__ import annotations

import base64
from typing import Any, Mapping
from urllib.parse import quote

from .base import ImageAdapter, ImageRequest, ImageSpec, RawImage, aspect_pair
from ..providers.base import UpstreamFailure


class GoogleImageAdapter(ImageAdapter):
    spec = ImageSpec(
        id="google",
        name="Google Gemini and Imagen",
        base_url="https://generativelanguage.googleapis.com/v1beta",
        key_page="https://aistudio.google.com/app/apikey",
        free_tier=True,
        default_models=("imagen-3.0-generate-002", "gemini-2.5-flash-image"),
        supports=("aspect_ratio", "count", "negative_prompt", "seed"),
    )

    @staticmethod
    def _is_gemini(model: str) -> bool:
        return model.lower().startswith("gemini")

    def endpoint(self, model: str, base_url: str | None = None) -> str:
        base = (base_url or self.spec.base_url).rstrip("/")
        action = "generateContent" if self._is_gemini(model) else "predict"
        return f"{base}/models/{quote(model, safe='')}:{action}"

    def headers(self, key: str) -> dict[str, str]:
        return {
            "x-goog-api-key": key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def payload(self, request: ImageRequest) -> dict[str, Any]:
        options = request.options or {}
        if self._is_gemini(request.model):
            width, height = aspect_pair(request.aspect_ratio)
            return {
                "contents": [{"role": "user", "parts": [{"text": request.prompt}]}],
                "generationConfig": {
                    "responseModalities": ["TEXT", "IMAGE"],
                    "candidateCount": max(1, min(4, request.count)),
                    "imageConfig": {"aspectRatio": f"{width}:{height}"},
                },
            }
        width, height = aspect_pair(request.aspect_ratio)
        parameters: dict[str, Any] = {
            "sampleCount": max(1, min(4, request.count)),
            "aspectRatio": f"{width}:{height}",
        }
        if request.negative_prompt:
            parameters["negativePrompt"] = request.negative_prompt
        if request.seed is not None:
            parameters["seed"] = int(request.seed)
        if isinstance(options.get("quality"), str) and options["quality"]:
            parameters["personGeneration"] = "allow_adult"
        return {
            "instances": [{"prompt": request.prompt}],
            "parameters": parameters,
        }

    def parse(self, body: Mapping[str, Any]) -> list[RawImage]:
        images: list[RawImage] = []
        if isinstance(body.get("predictions"), list):
            for entry in body["predictions"]:
                if not isinstance(entry, Mapping):
                    continue
                encoded = entry.get("bytesBase64Encoded")
                if not isinstance(encoded, str) or not encoded:
                    continue
                try:
                    data = base64.b64decode(encoded, validate=True)
                except (ValueError, TypeError) as exc:
                    raise UpstreamFailure(
                        "request_error", "The provider returned an unreadable image."
                    ) from exc
                mime = entry.get("mimeType")
                images.append(
                    RawImage(
                        data=data,
                        mime=str(mime) if isinstance(mime, str) else None,
                    )
                )
            return images
        candidates = body.get("candidates")
        if isinstance(candidates, list):
            for candidate in candidates:
                if not isinstance(candidate, Mapping):
                    continue
                content = candidate.get("content")
                parts = content.get("parts") if isinstance(content, Mapping) else None
                if not isinstance(parts, list):
                    continue
                for part in parts:
                    if not isinstance(part, Mapping):
                        continue
                    inline = part.get("inlineData") or part.get("inline_data")
                    if not isinstance(inline, Mapping):
                        continue
                    encoded = inline.get("data")
                    if not isinstance(encoded, str) or not encoded:
                        continue
                    try:
                        data = base64.b64decode(encoded, validate=True)
                    except (ValueError, TypeError):
                        continue
                    mime = inline.get("mimeType") or inline.get("mime_type")
                    images.append(
                        RawImage(
                            data=data,
                            mime=str(mime) if isinstance(mime, str) else None,
                        )
                    )
        return images
