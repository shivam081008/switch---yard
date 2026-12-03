/**
 * Key metadata that is safe to store next to the vault.
 *
 * Only the last four characters and the times a key was used or checked are
 * kept here. The key value itself never leaves the vault and never enters this
 * record, an export or a diagnostic report.
 */

export const KEY_META_KEY = "switchyard.keymeta";
export const LAST4_LENGTH = 4;

export function last4Of(key) {
  const value = String(key == null ? "" : key).trim();
  if (value.length < 8) return "";
  return value.slice(-LAST4_LENGTH);
}

export function maskKey(key, { last4 = "", hide = false } = {}) {
  if (hide) return "stored";
  const suffix = last4 || last4Of(key);
  return suffix ? `**** ${suffix}` : "stored";
}

export function normalizeKeyMeta(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  for (const [providerId, value] of Object.entries(raw)) {
    if (typeof providerId !== "string" || !providerId || providerId.length > 80) continue;
    if (!value || typeof value !== "object") continue;
    const last4 = typeof value.last4 === "string" ? value.last4.slice(-LAST4_LENGTH) : "";
    clean[providerId] = {
      last4,
      lastUsedAt: Number.isFinite(Number(value.lastUsedAt)) ? Number(value.lastUsedAt) : null,
      lastCheckedAt: Number.isFinite(Number(value.lastCheckedAt)) ? Number(value.lastCheckedAt) : null,
      lastCheck: value.lastCheck === "valid" || value.lastCheck === "invalid" ? value.lastCheck : null,
    };
  }
  return clean;
}

export function setKeyMeta(meta, providerId, patch) {
  const next = { ...meta };
  next[providerId] = {
    ...(next[providerId] || { last4: "", lastUsedAt: null, lastCheckedAt: null, lastCheck: null }),
    ...patch,
  };
  return normalizeKeyMeta(next);
}

export function markKeyUsed(meta, providerId, now = Date.now()) {
  return setKeyMeta(meta, providerId, { lastUsedAt: now });
}

export function markKeyChecked(meta, providerId, outcome, now = Date.now()) {
  return setKeyMeta(meta, providerId, {
    lastCheckedAt: now,
    lastCheck: outcome === "valid" ? "valid" : "invalid",
  });
}

export function dropKeyMeta(meta, providerId) {
  const next = { ...meta };
  delete next[providerId];
  return normalizeKeyMeta(next);
}

/** Recheck runs one provider at a time with a pause between calls. */
export function planRecheck(providerIds, { delayMs = 1200 } = {}) {
  return (Array.isArray(providerIds) ? providerIds : [])
    .filter((id) => typeof id === "string" && id)
    .map((providerId, index) => ({ providerId, delayMs: index === 0 ? 0 : delayMs }));
}

export function recheckProgress(done, total) {
  const count = Math.max(0, Math.round(Number(total) || 0));
  const finished = Math.max(0, Math.min(count, Math.round(Number(done) || 0)));
  return { done: finished, total: count, complete: count > 0 && finished >= count };
}
