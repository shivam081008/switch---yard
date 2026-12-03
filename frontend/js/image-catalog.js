/**
 * Image providers mirrored from the backend. The backend stays the authority;
 * this list lets the interface render before the catalog request answers and
 * still work offline. Model names are editable in Settings.
 */
export const IMAGE_PROVIDERS = Object.freeze([
  {
    id: "openai",
    listsModels: true,
    name: "OpenAI",
    freeTier: false,
    keyPage: "https://platform.openai.com/api-keys",
    defaultModels: ["gpt-image-1", "dall-e-3"],
    supports: ["size", "count", "quality", "style"],
  },
  {
    id: "google",
    listsModels: true,
    name: "Google Gemini and Imagen",
    freeTier: true,
    keyPage: "https://aistudio.google.com/app/apikey",
    defaultModels: ["imagen-3.0-generate-002", "gemini-2.5-flash-image"],
    supports: ["aspect_ratio", "count", "negative_prompt", "seed"],
  },
  {
    id: "stability",
    name: "Stability AI",
    freeTier: false,
    keyPage: "https://platform.stability.ai/account/keys",
    defaultModels: ["core", "sd3.5-large"],
    supports: ["negative_prompt", "aspect_ratio", "seed", "count"],
  },
  {
    id: "bfl",
    name: "Black Forest Labs (FLUX)",
    freeTier: false,
    keyPage: "https://api.bfl.ai/keys",
    defaultModels: ["flux-pro-1.1", "flux-dev"],
    supports: ["size", "seed", "count"],
  },
  {
    id: "xai",
    listsModels: true,
    name: "xAI",
    freeTier: false,
    keyPage: "https://console.x.ai",
    defaultModels: ["grok-2-image"],
    supports: ["count", "aspect_ratio"],
  },
  {
    id: "together",
    name: "Together AI",
    freeTier: true,
    keyPage: "https://api.together.ai/settings/api-keys",
    defaultModels: ["black-forest-labs/FLUX.1-schnell-Free", "black-forest-labs/FLUX.1-schnell"],
    supports: ["size", "count", "seed"],
  },
  {
    id: "fal",
    name: "fal",
    freeTier: false,
    keyPage: "https://fal.ai/dashboard/keys",
    defaultModels: ["fal-ai/flux/schnell", "fal-ai/flux/dev"],
    supports: ["size", "count", "seed", "negative_prompt"],
  },
  {
    id: "openrouter",
    listsModels: true,
    name: "OpenRouter",
    freeTier: false,
    keyPage: "https://openrouter.ai/keys",
    defaultModels: ["google/gemini-2.5-flash-image", "openai/gpt-image-1"],
    supports: ["aspect_ratio", "count"],
  },
  {
    id: "custom",
    listsModels: true,
    name: "Custom OpenAI compatible endpoint",
    freeTier: false,
    keyPage: "https://platform.openai.com/docs/api-reference/images",
    defaultModels: ["gpt-image-1"],
    supports: ["size", "count", "quality"],
    requiresBaseUrl: true,
  },
]);

export const IMAGE_PROVIDER_IDS = Object.freeze(IMAGE_PROVIDERS.map((provider) => provider.id));

export function imageProviderInfo(providerId) {
  const base = String(providerId || "").startsWith("custom:") ? "custom" : providerId;
  return IMAGE_PROVIDERS.find((provider) => provider.id === base) || null;
}

export function imageSupports(providerId, option) {
  const provider = imageProviderInfo(providerId);
  return Boolean(provider && provider.supports.includes(option));
}

export function imageModelName(settings, providerId) {
  const configured = settings && settings.imageModels ? settings.imageModels[providerId] : "";
  if (typeof configured === "string" && configured.trim()) return configured.trim();
  const provider = imageProviderInfo(providerId);
  return provider && provider.defaultModels.length ? provider.defaultModels[0] : "";
}

/** Only providers with a key and image capability become model entries. */
export function imageModelEntries({ settings, keys = {}, customApis = [], statusFor = null }) {
  const entries = [];
  for (const provider of IMAGE_PROVIDERS) {
    if (provider.id === "custom") continue;
    if (!keys[provider.id]) continue;
    const model = imageModelName(settings, provider.id);
    if (!model) continue;
    entries.push({
      providerId: provider.id,
      name: provider.name,
      model,
      supports: provider.supports,
      freeTier: provider.freeTier,
      keyStored: true,
      baseUrl:
        provider.id === "custom" && settings && settings.customImageBaseUrl
          ? settings.customImageBaseUrl
          : undefined,
      status: statusFor ? statusFor(provider.id) : "ready",
    });
  }
  for (const api of customApis) {
    if (!keys[api.id]) continue;
    const model = imageModelName(settings, api.id) || api.model || "gpt-image-1";
    entries.push({
      providerId: api.id,
      name: api.name,
      model,
      supports: ["size", "count", "quality"],
      freeTier: false,
      keyStored: true,
      baseUrl: api.baseUrl,
      status: statusFor ? statusFor(api.id) : "ready",
    });
  }
  return entries;
}

export function rankedImageEntries(settings, entries) {
  const order = settings && Array.isArray(settings.imageFallbackOrder)
    ? settings.imageFallbackOrder
    : [];
  const byId = new Map(entries.map((entry) => [entry.providerId, entry]));
  const ranked = [];
  for (const id of order) {
    const entry = byId.get(id);
    if (entry) {
      ranked.push(entry);
      byId.delete(id);
    }
  }
  for (const entry of entries) {
    if (byId.has(entry.providerId)) {
      ranked.push(entry);
      byId.delete(entry.providerId);
    }
  }
  return ranked;
}

export function imageModelLabel(providerId, model) {
  const provider = imageProviderInfo(providerId);
  return `${provider ? provider.name : providerId} / ${model}`;
}
