/**
 * How much browser storage Switchyard uses.
 *
 * navigator.storage.estimate gives the origin total when it is available. The
 * per area numbers are measured from the stored text either way, so the
 * breakdown adds up even without the API.
 */

export const USAGE_AREAS = Object.freeze(["chats", "trash", "drafts", "caches", "settings"]);

export const AREA_LABEL_KEYS = Object.freeze({
  chats: "storage.area.chats",
  trash: "storage.area.trash",
  drafts: "storage.area.drafts",
  caches: "storage.area.caches",
  settings: "storage.area.settings",
});

/** Rough byte size of a serialized value, UTF-16 code units doubled. */
export function bytesOf(value) {
  if (value == null) return 0;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (!text) return 0;
  try {
    return new TextEncoder().encode(text).length;
  } catch (error) {
    return text.length * 2;
  }
}

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "0 KB";
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Build the breakdown. `estimate` is the object navigator.storage.estimate
 * resolves to, or null when the API is missing.
 */
export function buildUsageReport({
  estimate = null,
  chats = [],
  trash = [],
  drafts = {},
  settings = null,
  cacheNames = [],
} = {}) {
  const areas = {
    chats: bytesOf(chats),
    trash: bytesOf(trash),
    drafts: bytesOf(drafts),
    caches: bytesOf(cacheNames),
    settings: bytesOf(settings),
  };
  const measured = Object.values(areas).reduce((total, value) => total + value, 0);
  const apiUsage = estimate && Number.isFinite(Number(estimate.usage)) ? Number(estimate.usage) : null;
  const quota = estimate && Number.isFinite(Number(estimate.quota)) ? Number(estimate.quota) : null;
  return {
    areas,
    measured,
    usage: apiUsage !== null ? apiUsage : measured,
    quota,
    source: apiUsage !== null ? "estimate" : "fallback",
    percentOfQuota: quota ? Math.min(100, Math.round(((apiUsage !== null ? apiUsage : measured) / quota) * 100)) : null,
  };
}

/** Chats older than the chosen date, for the cleanup preview. */
export function chatsBefore(chats, cutoff) {
  const limit = Number(cutoff);
  if (!Number.isFinite(limit)) return [];
  return (Array.isArray(chats) ? chats : []).filter((chat) => Number(chat.updatedAt) < limit);
}

/**
 * Summarize a cleanup before it runs. Nothing is removed here.
 */
export function cleanupPreview({
  chats = [],
  before = null,
  trash = [],
  cacheNames = [],
  includeTrash = false,
  includeCaches = false,
} = {}) {
  const oldChats = before === null ? [] : chatsBefore(chats, before);
  const bytes =
    bytesOf(oldChats) + (includeTrash ? bytesOf(trash) : 0) + (includeCaches ? bytesOf(cacheNames) : 0);
  return {
    chats: oldChats,
    chatCount: oldChats.length,
    trashCount: includeTrash ? trash.length : 0,
    cacheCount: includeCaches ? cacheNames.length : 0,
    bytes,
    empty: oldChats.length === 0 && (!includeTrash || trash.length === 0) && (!includeCaches || cacheNames.length === 0),
  };
}
