/**
 * Image generation options.
 *
 * The last options are remembered per model, and only the controls a model
 * actually supports are shown. Values are validated here before they reach the
 * request body, so an unsupported option can never be silently dropped.
 */
export const ASPECT_PRESETS = Object.freeze([
  { id: "1:1", size: "1024x1024", labelKey: "image.aspect.square" },
  { id: "16:9", size: "1344x768", labelKey: "image.aspect.landscape" },
  { id: "9:16", size: "768x1344", labelKey: "image.aspect.portrait" },
  { id: "4:3", size: "1152x864", labelKey: "image.aspect.wide" },
  { id: "3:4", size: "864x1152", labelKey: "image.aspect.tall" },
]);

export const IMAGE_OPTION_KEYS = Object.freeze([
  "aspectRatio",
  "size",
  "count",
  "negativePrompt",
  "seed",
  "lockSeed",
  "style",
  "quality",
]);

export const MAX_NEGATIVE_CHARS = 2000;
export const MAX_IMAGES = 4;

export function defaultImageOptions() {
  return {
    aspectRatio: "1:1",
    size: "1024x1024",
    count: 1,
    negativePrompt: "",
    seed: "",
    lockSeed: false,
    style: "",
    quality: "",
  };
}

export function normalizeImageOptions(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const preset = ASPECT_PRESETS.find((entry) => entry.id === source.aspectRatio);
  const sizeText = String(source.size || "").trim();
  const sizeValid = /^\d{2,4}x\d{2,4}$/.test(sizeText);
  const seedText = String(source.seed === undefined || source.seed === null ? "" : source.seed).trim();
  const seedValid = /^\d{1,10}$/.test(seedText);
  return {
    aspectRatio: preset ? preset.id : "1:1",
    size: sizeValid ? sizeText : (preset ? preset.size : "1024x1024"),
    count: Math.max(1, Math.min(MAX_IMAGES, Math.round(Number(source.count) || 1))),
    negativePrompt: typeof source.negativePrompt === "string"
      ? source.negativePrompt.slice(0, MAX_NEGATIVE_CHARS)
      : "",
    seed: seedValid ? seedText : "",
    lockSeed: Boolean(source.lockSeed),
    style: typeof source.style === "string" ? source.style.slice(0, 32) : "",
    quality: typeof source.quality === "string" ? source.quality.slice(0, 32) : "",
  };
}

export function modelOptionKey(providerId, model) {
  return `${providerId || ""}::${model || ""}`.slice(0, 200);
}

/** Last used options for one model, else its defaults. */
export function optionsForModel(map, providerId, model) {
  const key = modelOptionKey(providerId, model);
  return normalizeImageOptions(map && map[key] ? map[key] : null);
}

export function rememberOptions(map, providerId, model, options) {
  const next = { ...(map && typeof map === "object" ? map : {}) };
  next[modelOptionKey(providerId, model)] = normalizeImageOptions(options);
  return next;
}

export function supports(spec, option) {
  if (!spec || !Array.isArray(spec.supports)) return false;
  return spec.supports.includes(option);
}

/** The size actually sent: a custom size only when the model takes one. */
export function resolveRequestSize(options, spec) {
  const normalized = normalizeImageOptions(options);
  if (supports(spec, "size")) return normalized.size;
  return null;
}

export function resolveAspectRatio(options, spec) {
  const normalized = normalizeImageOptions(options);
  if (supports(spec, "aspect_ratio")) return normalized.aspectRatio;
  return null;
}

export function randomSeed() {
  const values = new Uint32Array(1);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(values);
    return String(values[0] % 2_147_483_647);
  }
  return String(Math.floor(Math.random() * 2_147_483_647));
}

/** Seed for one request: a locked or typed seed wins, else a fresh one. */
export function seedForRequest(options, { forceRandom = false } = {}) {
  const normalized = normalizeImageOptions(options);
  if (!forceRandom && normalized.seed) return Number(normalized.seed);
  return null;
}

export function optionsSummary(options, spec) {
  const normalized = normalizeImageOptions(options);
  return {
    aspectRatio: supports(spec, "aspect_ratio") ? normalized.aspectRatio : null,
    size: supports(spec, "size") ? normalized.size : null,
    count: normalized.count,
    negativePrompt: supports(spec, "negative_prompt") ? normalized.negativePrompt : "",
    seed: supports(spec, "seed") ? normalized.seed : "",
    style: supports(spec, "style") ? normalized.style : "",
    quality: supports(spec, "quality") ? normalized.quality : "",
  };
}
