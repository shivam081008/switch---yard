"""Pydantic request and response models for the Switchyard API."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .config import get_settings

Role = Literal["user", "assistant", "system", "system-note"]
ErrorKind = Literal["switch", "key_rejected", "request_error"]


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Role
    content: str = Field(min_length=0, max_length=100_000)


class _MessageBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    messages: list[ChatMessage]

    @field_validator("messages")
    @classmethod
    def _check_batch(cls, value: list[ChatMessage]) -> list[ChatMessage]:
        settings = get_settings()
        if not value:
            raise ValueError("At least one message is required.")
        if len(value) > settings.max_messages:
            raise ValueError(f"At most {settings.max_messages} messages are allowed.")
        total = 0
        for message in value:
            if len(message.content) > settings.max_message_chars:
                raise ValueError(
                    f"A message is longer than {settings.max_message_chars} characters."
                )
            total += len(message.content)
        if total > settings.max_total_chars:
            raise ValueError("The conversation is too large for one request.")
        if not any(m.role in {"user", "assistant"} and m.content.strip() for m in value):
            raise ValueError("At least one message needs readable content.")
        return value


class TestKeyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1, max_length=64)
    model: str = Field(default="", max_length=128)
    base_url: str | None = Field(default=None, max_length=2048)


class ChatRequest(_MessageBatch):
    provider: str = Field(min_length=1, max_length=64)
    model: str = Field(default="", max_length=128)
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    max_tokens: int = Field(default=1024, ge=1, le=32_000)
    system: str | None = Field(default=None, max_length=16_000)
    base_url: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def _check_model(self) -> "ChatRequest":
        if not self.model.strip():
            raise ValueError("A model name is required.")
        return self


class SummarizeRequest(_MessageBatch):
    provider: str = Field(min_length=1, max_length=64)
    model: str = Field(default="", max_length=128)
    max_tokens: int = Field(default=400, ge=32, le=2000)
    base_url: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def _check_model(self) -> "SummarizeRequest":
        if not self.model.strip():
            raise ValueError("A model name is required.")
        return self


class EnhanceRequest(BaseModel):
    """One draft prompt to rewrite. Nothing is stored or logged."""

    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1, max_length=64)
    model: str = Field(default="", max_length=128)
    text: str = Field(min_length=1, max_length=32_000)
    base_url: str | None = Field(default=None, max_length=2048)
    mode: str = Field(default="text", max_length=16)

    @model_validator(mode="after")
    def _check_input(self) -> "EnhanceRequest":
        if self.mode not in {"text", "image"}:
            raise ValueError("The mode must be text or image.")
        if not self.model.strip():
            raise ValueError("A model name is required.")
        if not self.text.strip():
            raise ValueError("The draft is empty.")
        limit = get_settings().max_message_chars
        if len(self.text) > limit:
            raise ValueError(f"The draft is longer than {limit} characters.")
        return self


class ImageOptions(BaseModel):
    """Style and quality values the selected model may accept."""

    model_config = ConfigDict(extra="forbid")

    quality: str | None = Field(default=None, max_length=32)
    style: str | None = Field(default=None, max_length=32)


class ImageGenerateRequest(BaseModel):
    """One image request. Nothing here is stored or logged."""

    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1, max_length=64)
    model: str = Field(default="", max_length=128)
    prompt: str = Field(min_length=1, max_length=4000)
    negative_prompt: str | None = Field(default=None, max_length=2000)
    size: str | None = Field(default=None, pattern=r"^\d{2,4}x\d{2,4}$")
    aspect_ratio: Literal["1:1", "4:3", "3:4", "16:9", "9:16"] | None = None
    count: int = Field(default=1, ge=1, le=4)
    seed: int | None = Field(default=None, ge=0, le=2_147_483_647)
    options: ImageOptions | None = None
    base_url: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def _check_image_request(self) -> "ImageGenerateRequest":
        if not self.model.strip():
            raise ValueError("An image model name is required.")
        if not self.prompt.strip():
            raise ValueError("The prompt is empty.")
        if self.size is not None:
            width, _, height = self.size.partition("x")
            for part in (width, height):
                if not 64 <= int(part) <= 4096:
                    raise ValueError("Image size must be between 64 and 4096 pixels.")
        return self


class ImageTestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1, max_length=64)
    model: str = Field(default="", max_length=128)
    base_url: str | None = Field(default=None, max_length=2048)
    confirm: bool = False


class ImageTestResponse(BaseModel):
    status: Literal["valid", "invalid", "rate_limited", "error", "cost"]
    message: str


class Usage(BaseModel):
    input_tokens: int | None = None
    output_tokens: int | None = None


class ProviderModelsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1, max_length=64)
    base_url: str | None = Field(default=None, max_length=2048)
    kind: Literal["text", "image"] = "text"


class ProviderModelsResponse(BaseModel):
    status: Literal["ok", "invalid", "error"]
    models: list[str]
    suggested: str | None
    message: str


class TestKeyResponse(BaseModel):
    status: Literal["valid", "invalid", "rate_limited", "error"]
    message: str


class SummarizeResponse(BaseModel):
    summary: str


class EnhanceResponse(BaseModel):
    prompt: str


class ProviderInfo(BaseModel):
    id: str
    name: str
    defaultModels: list[str]
    freeTier: bool
    keyPage: str
    requiresBaseUrl: bool


class ProvidersResponse(BaseModel):
    providers: list[ProviderInfo]


class HealthResponse(BaseModel):
    status: Literal["ok"]
