/**
 * Provider catalog mirrored from the backend registry. The backend remains the
 * authority for what can be called; this list drives the interface.
 */
import { t } from "./i18n.js";

export const PROVIDERS = Object.freeze([
  {
    id: "openai",
    name: "OpenAI",
    freeTier: false,
    requiresBaseUrl: false,
    keyPage: "https://platform.openai.com/api-keys",
    defaultModels: ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"],
    contextWindow: 128000,
    keyHint: "Starts with sk-",
    keySteps: "Open platform.openai.com, choose API keys, then Create new secret key. Copy it once, the page will not show it again.",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    freeTier: false,
    requiresBaseUrl: false,
    keyPage: "https://console.anthropic.com/settings/keys",
    defaultModels: ["claude-sonnet-4-5", "claude-haiku-4-5"],
    contextWindow: 200000,
    keyHint: "Starts with sk-ant-",
    keySteps: "Open console.anthropic.com, go to Settings then API keys, and create a key. A billing method has to be on the account for calls to work.",
  },
  {
    id: "google",
    name: "Google Gemini",
    freeTier: true,
    requiresBaseUrl: false,
    keyPage: "https://aistudio.google.com/app/apikey",
    defaultModels: ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-pro"],
    contextWindow: 1000000,
    keyHint: "Starts with AIza",
    keySteps: "Open Google AI Studio, choose Get API key, then Create API key. The free tier has request limits per minute and per day.",
  },
  {
    id: "mistral",
    name: "Mistral",
    freeTier: true,
    requiresBaseUrl: false,
    keyPage: "https://console.mistral.ai/api-keys",
    defaultModels: ["mistral-small-latest", "mistral-large-latest", "open-mistral-nemo"],
    contextWindow: 128000,
    keyHint: "A long alphanumeric string",
    keySteps: "Open console.mistral.ai, go to API keys, and create a new key. The free experiment tier is rate limited.",
  },
  {
    id: "groq",
    name: "Groq",
    freeTier: true,
    requiresBaseUrl: false,
    keyPage: "https://console.groq.com/keys",
    defaultModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    contextWindow: 128000,
    keyHint: "Starts with gsk_",
    keySteps: "Open console.groq.com, go to API keys, and create a key. Groq has a free tier with per minute token limits.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    freeTier: true,
    requiresBaseUrl: false,
    keyPage: "https://openrouter.ai/keys",
    defaultModels: [
      "meta-llama/llama-3.3-70b-instruct",
      "google/gemini-2.0-flash-001",
      "openai/gpt-4o-mini",
    ],
    contextWindow: 128000,
    keyHint: "Starts with sk-or-",
    keySteps: "Open openrouter.ai, sign in, then create a key on the keys page. Model names use the vendor/model form. Some models are free and show a zero price.",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    freeTier: false,
    requiresBaseUrl: false,
    keyPage: "https://platform.deepseek.com/api_keys",
    defaultModels: ["deepseek-chat", "deepseek-reasoner"],
    contextWindow: 64000,
    keyHint: "Starts with sk-",
    keySteps: "Open platform.deepseek.com, go to API keys, and create one. The account needs a balance before requests are accepted.",
  },
  {
    id: "xai",
    name: "xAI",
    freeTier: false,
    requiresBaseUrl: false,
    keyPage: "https://console.x.ai",
    defaultModels: ["grok-2-latest", "grok-3-mini"],
    contextWindow: 131072,
    keyHint: "Starts with xai-",
    keySteps: "Open console.x.ai, create a team if needed, then create an API key under the API keys section.",
  },
  {
    id: "cerebras",
    name: "Cerebras",
    freeTier: true,
    requiresBaseUrl: false,
    keyPage: "https://cloud.cerebras.ai",
    defaultModels: ["llama3.3-70b", "llama3.1-8b"],
    contextWindow: 32000,
    keyHint: "Starts with csk-",
    keySteps: "Open cloud.cerebras.ai, sign in, and create an API key from the API keys page. A free tier is available with request limits.",
  },
  {
    id: "custom",
    name: "Custom OpenAI compatible endpoint",
    freeTier: false,
    requiresBaseUrl: true,
    keyPage: "https://platform.openai.com/docs/api-reference",
    defaultModels: ["gpt-4o-mini"],
    contextWindow: 32000,
    keyHint: "The key your endpoint expects",
    keySteps: "Enter the https base URL of any endpoint that follows the OpenAI chat completions format, for example a self hosted gateway on a public address. Private and loopback addresses are refused by the server.",
  },
]);

export const STATUS_KEYS = Object.freeze({
  "not-configured": "status.notConfigured",
  ready: "status.ready",
  rejected: "status.rejected",
  cooling: "status.cooling",
});

/** Translated status text, for example Ready or Cooling down. */
export function statusLabel(status) {
  return t(STATUS_KEYS[status] || STATUS_KEYS["not-configured"]);
}

export const STATUS_LABELS = Object.freeze({
  "not-configured": "Not configured",
  ready: "Ready",
  rejected: "Rejected",
  cooling: "Cooling down",
});

/*
 * Custom APIs. The backend only knows one generic provider, "custom", which
 * requires a base URL on every request. The interface can hold several named
 * custom endpoints, each with its own id, so keys and fallback order stay
 * separate. The wire provider is resolved by wireProviderId().
 */
export const CUSTOM_ID = "custom";
export const CUSTOM_API_PREFIX = "custom:";
export const MAX_CUSTOM_APIS = 20;

let customApis = [];

export function isCustomApiId(providerId) {
  return providerId === CUSTOM_ID || String(providerId || "").startsWith(CUSTOM_API_PREFIX);
}

/** Replace the in memory list. Called once per page after storage loads. */
export function setCustomApis(list) {
  customApis = (Array.isArray(list) ? list : []).slice(0, MAX_CUSTOM_APIS);
}

export function getCustomApis() {
  return customApis.slice();
}

function customAsProvider(entry) {
  return {
    id: entry.id,
    name: entry.name,
    freeTier: false,
    requiresBaseUrl: true,
    isCustom: true,
    keyPage: "",
    defaultModels: entry.model ? [entry.model] : [],
    contextWindow: entry.contextWindow || 32000,
    keyHint: "The key your endpoint expects",
    keySteps: "",
    model: entry.model || "",
    baseUrl: entry.baseUrl || "",
  };
}

/** Built in providers plus the saved custom APIs, in display order. */
export function providerCatalog() {
  return PROVIDERS.filter((provider) => provider.id !== CUSTOM_ID).concat(
    customApis.map(customAsProvider)
  );
}

export function getProvider(providerId) {
  return (
    providerCatalog().find((provider) => provider.id === providerId) ||
    PROVIDERS.find((provider) => provider.id === providerId) ||
    null
  );
}

/** Provider id to send to the backend. Every custom API maps to "custom". */
export function wireProviderId(providerId) {
  return isCustomApiId(providerId) ? CUSTOM_ID : providerId;
}

export function providerName(providerId) {
  const provider = getProvider(providerId);
  if (provider) return provider.name;
  return isCustomApiId(providerId) ? "Custom API" : providerId;
}

export function providerModelLabel(providerId, model) {
  if (!providerId) return "Unknown model";
  const name = providerName(providerId);
  return model ? `${name} / ${model}` : name;
}

export function suggestedModels(providerId) {
  const provider = getProvider(providerId);
  return provider ? provider.defaultModels.slice() : [];
}

export function isFreeTier(providerId) {
  const provider = getProvider(providerId);
  return Boolean(provider && provider.freeTier);
}
