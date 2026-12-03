/**
 * Thin wrapper over the /api endpoints. The key travels in a request header
 * and is never placed in a URL or a log line.
 *
 * Custom APIs have their own ids in the interface but are all sent to the
 * backend as the generic "custom" provider, with the base URL in the body.
 */
import { wireProviderId } from "./providers.js";
export class ApiError extends Error {
  constructor(message, { status = 0, kind = "request_error" } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.kind = kind;
  }
}

async function readErrorMessage(response) {
  try {
    const data = await response.json();
    return typeof data.message === "string" ? data.message : "";
  } catch (error) {
    return "";
  }
}

export async function getJson(path, options = {}) {
  const response = await fetch(path, {
    method: "GET",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    ...options,
  });
  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), { status: response.status });
  }
  return response.json();
}

export function fetchProviders() {
  return getJson("/api/providers");
}

export function fetchHealth() {
  return getJson("/api/health");
}

export async function fetchProviderModels({ provider, baseUrl, key, kind = "text", signal }) {
  const response = await fetch("/api/provider-models", {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Provider-Key": key || "",
    },
    body: JSON.stringify({
      provider: wireProviderId(provider),
      base_url: baseUrl || null,
      kind: kind === "image" ? "image" : "text",
    }),
  });
  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), { status: response.status });
  }
  return response.json();
}

export async function testProviderKey({ provider, model, baseUrl, key, signal }) {
  const response = await fetch("/api/test-key", {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Provider-Key": key || "",
    },
    body: JSON.stringify({
      provider: wireProviderId(provider),
      model: model || "",
      base_url: baseUrl || null,
    }),
  });
  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), { status: response.status });
  }
  return response.json();
}

export async function summarizeConversation({
  provider,
  model,
  messages,
  baseUrl,
  key,
  signal,
}) {
  const response = await fetch("/api/summarize", {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Provider-Key": key || "",
    },
    body: JSON.stringify({
      provider: wireProviderId(provider),
      model,
      messages,
      base_url: baseUrl || null,
    }),
  });
  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), { status: response.status });
  }
  const data = await response.json();
  return typeof data.summary === "string" ? data.summary : "";
}

export async function enhanceText({ provider, model, text, baseUrl, key, signal, mode = "text" }) {
  const response = await fetch("/api/enhance", {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Provider-Key": key || "",
    },
    body: JSON.stringify({
      provider: wireProviderId(provider),
      model,
      text,
      base_url: baseUrl || null,
      mode,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data && typeof data.message === "string" ? data.message : "", {
      status: response.status,
      kind: data && typeof data.kind === "string" ? data.kind : "request_error",
    });
  }
  return data && typeof data.prompt === "string" ? data.prompt : "";
}

/**
 * Parse a server sent event stream. Calls onEvent for every frame and resolves
 * with the last usage object that arrived.
 */
export async function streamChat({
  provider,
  model,
  messages,
  system,
  temperature,
  maxTokens,
  baseUrl,
  key,
  signal,
  onEvent,
}) {
  const response = await fetch("/api/chat/stream", {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "X-Provider-Key": key || "",
    },
    body: JSON.stringify({
      provider: wireProviderId(provider),
      model,
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
      system: system || null,
      temperature,
      max_tokens: maxTokens,
      base_url: baseUrl || null,
    }),
  });

  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), { status: response.status });
  }
  if (!response.body) {
    throw new ApiError("This browser cannot read a streamed answer.", { status: 0 });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let usage = null;

  const dispatch = (block) => {
    let eventName = "message";
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (!dataLines.length) return;
    const raw = dataLines.join("\n");
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (error) {
      payload = { text: raw };
    }
    if (eventName === "usage") usage = payload;
    onEvent({ type: eventName, data: payload });
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        dispatch(block);
        boundary = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } finally {
    reader.releaseLock();
  }
  return usage;
}
