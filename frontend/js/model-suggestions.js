/**
 * Pick the model a key test should use from the provider's live model list.
 *
 * A typed model the provider still lists is kept exactly as typed. Anything
 * else (empty, retired, mistyped) is replaced by the suggested model, so a
 * saved name can never quietly go stale.
 */
export function resolveModelChoice(current, models, suggested) {
  const listed = (Array.isArray(models) ? models : [])
    .map((name) => (typeof name === "string" ? name.trim() : ""))
    .filter(Boolean);
  const typed = typeof current === "string" ? current.trim() : "";
  if (typed && listed.includes(typed)) {
    return { model: typed, changed: false };
  }
  const next =
    suggested && listed.includes(suggested) ? suggested : listed[0] || "";
  if (!next) {
    return { model: typed, changed: false };
  }
  return { model: next, changed: next !== typed };
}

const IMAGE_MODEL_HINTS = ["image", "dall-e", "imagen", "flux"];

export function isImageModelId(modelId) {
  const lowered = String(modelId || "").toLowerCase();
  return IMAGE_MODEL_HINTS.some((hint) => lowered.includes(hint));
}

/**
 * Pick an image model from a live (text) model list: a preferred image
 * model the provider lists wins, else the first image-named model, else
 * nothing. Used when a text key test also sets up the image side.
 */
export function pickImageModel(models, preferredImageModels) {
  const listed = (Array.isArray(models) ? models : [])
    .map((name) => (typeof name === "string" ? name.trim() : ""))
    .filter((name) => name && isImageModelId(name));
  if (!listed.length) return "";
  for (const candidate of Array.isArray(preferredImageModels) ? preferredImageModels : []) {
    if (listed.includes(candidate)) return candidate;
  }
  return listed[0];
}
