/**
 * Thin wrapper over the image endpoints. The key travels in a header exactly
 * like the chat calls, and the response carries image bytes, never a provider
 * URL the browser would load.
 */
import { wireProviderId } from "./providers.js";

export class ImageApiError extends Error {
  constructor(message, { status = 0, kind = "request_error" } = {}) {
    super(message);
    this.name = "ImageApiError";
    this.status = status;
    this.kind = kind;
  }
}

export async function fetchImageProviders() {
  const response = await fetch("/api/image/providers", {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new ImageApiError("The image provider list could not be read.");
  const data = await response.json();
  return Array.isArray(data.providers) ? data.providers : [];
}

export async function generateImage({
  provider,
  model,
  prompt,
  negativePrompt,
  size,
  aspectRatio,
  count,
  seed,
  options,
  baseUrl,
  key,
  signal,
}) {
  const response = await fetch("/api/image/generate", {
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
      prompt,
      negative_prompt: negativePrompt || null,
      size: size || null,
      aspect_ratio: aspectRatio || null,
      count: count || 1,
      seed: seed === null || seed === undefined ? null : Number(seed),
      options: options || null,
      base_url: baseUrl || null,
    }),
  });
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    throw new ImageApiError(
      data && typeof data.message === "string" ? data.message : "",
      {
        status: response.status,
        kind: data && typeof data.kind === "string" ? data.kind : "request_error",
      }
    );
  }
  return data && Array.isArray(data.images) ? data : { images: [], usage: null };
}

export async function testImageKey({ provider, model, baseUrl, key, confirm = false }) {
  const response = await fetch("/api/image/test", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Provider-Key": key || "",
    },
    body: JSON.stringify({
      provider: wireProviderId(provider),
      model,
      base_url: baseUrl || null,
      confirm,
    }),
  });
  if (!response.ok) {
    throw new ImageApiError("The image key test could not run.", { status: response.status });
  }
  return response.json();
}
