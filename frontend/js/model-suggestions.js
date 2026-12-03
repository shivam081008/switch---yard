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
