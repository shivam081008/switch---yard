/**
 * Usage sources and the automatic switch threshold.
 *
 * Providers do not report remaining tokens in one common way, so three honest
 * sources are evaluated and every number keeps the source it came from:
 *
 *   headers  rate limit headers returned with a reply (limit and remaining)
 *   quota    a limit the user typed, counted locally from reply usage
 *   context  how full the active model's context window is
 *
 * Nothing here talks to a server or invents a value. A model with no source is
 * reported as unknown and only failure switching applies to it.
 */
import { coolingDown, rankedProviders } from "./failover.js";

export const USAGE_SOURCES = Object.freeze({
  headers: "headers",
  quota: "quota",
  context: "context",
});

export const SOURCE_LABEL_KEYS = Object.freeze({
  headers: "usage.source.headers",
  quota: "usage.source.quota",
  context: "usage.source.context",
});

export const QUOTA_PERIODS = Object.freeze(["minute", "hour", "day", "week", "month"]);
export const QUOTA_PERIOD_KEYS = Object.freeze({
  minute: "usage.period.minute",
  hour: "usage.period.hour",
  day: "usage.period.day",
  week: "usage.period.week",
  month: "usage.period.month",
});

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, number));
}

export function clampThreshold(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return 100;
  return Math.max(1, Math.min(100, number));
}

export function normalizeResetTime(value) {
  const text = String(value || "").trim();
  if (!/^\d{1,2}:\d{2}$/.test(text)) return "00:00";
  const [hours, minutes] = text.split(":").map(Number);
  if (hours > 23 || minutes > 59) return "00:00";
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function normalizeQuota(raw, { unit = "tokens", now = Date.now() } = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const limit = Math.max(0, Math.round(Number(source.tokenLimit ?? source.limit) || 0));
  const period = QUOTA_PERIODS.includes(source.period) ? source.period : "day";
  const used = Math.max(0, Math.round(Number(source.usedTokens ?? source.used) || 0));
  const start = Number(source.periodStart);
  return {
    tokenLimit: limit,
    period,
    resetTime: normalizeResetTime(source.resetTime),
    usedTokens: used,
    periodStart: Number.isFinite(start) && start > 0 ? start : now,
    lastUsedAt: Number.isFinite(Number(source.lastUsedAt)) ? Number(source.lastUsedAt) : null,
    unit: source.unit === "images" ? "images" : unit,
  };
}

function resetParts(quota) {
  const [hours, minutes] = normalizeResetTime(quota.resetTime).split(":").map(Number);
  return { hours, minutes };
}

/** End of the current quota window, in milliseconds. */
export function quotaWindowEnd(quota, from = null) {
  const start = Number(from === null ? quota.periodStart : from);
  if (!Number.isFinite(start) || start <= 0) return 0;
  const { hours, minutes } = resetParts(quota);
  if (quota.period === "minute") return start + MINUTE;
  if (quota.period === "hour") return start + HOUR;
  const base = new Date(start);
  if (quota.period === "day") {
    const end = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes, 0, 0);
    if (end.getTime() <= start) end.setDate(end.getDate() + 1);
    return end.getTime();
  }
  if (quota.period === "week") {
    const end = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes, 0, 0);
    if (end.getTime() <= start) end.setDate(end.getDate() + 7);
    else end.setDate(end.getDate() + 6);
    if (end.getTime() > start + 7 * DAY) end.setTime(start + 7 * DAY);
    return end.getTime();
  }
  const end = new Date(base.getFullYear(), base.getMonth() + 1, 1, hours, minutes, 0, 0);
  return end.getTime();
}

/** Roll a quota forward when its window has passed. Returns a new object. */
export function rollQuota(quota, now = Date.now()) {
  let working = normalizeQuota(quota, { unit: quota && quota.unit });
  let guard = 0;
  let end = quotaWindowEnd(working, working.periodStart);
  while (end > 0 && end <= now && guard < 1000) {
    working = { ...working, periodStart: end, usedTokens: 0 };
    end = quotaWindowEnd(working, working.periodStart);
    guard += 1;
  }
  return working;
}

/** Local usage for a user-defined quota, or null when no limit is set. */
export function quotaUsage(rawQuota, now = Date.now()) {
  if (!rawQuota) return null;
  const quota = rollQuota(rawQuota, now);
  if (!quota.tokenLimit) return null;
  return {
    source: USAGE_SOURCES.quota,
    percent: clampPercent((quota.usedTokens / quota.tokenLimit) * 100),
    used: quota.usedTokens,
    limit: quota.tokenLimit,
    unit: quota.unit,
    resetAt: quotaWindowEnd(quota),
    updatedAt: quota.lastUsedAt,
    quota,
  };
}

/** One rate limit window returned by the backend, or null. */
export function headerUsage(window) {
  if (!window) return null;
  const limit = Number(window.limit);
  const remaining = Number(window.remaining);
  if (!Number.isFinite(limit) || limit <= 0 || !Number.isFinite(remaining)) return null;
  const reset = Number(window.resetAt);
  return {
    source: USAGE_SOURCES.headers,
    percent: clampPercent(((limit - remaining) / limit) * 100),
    used: Math.max(0, limit - remaining),
    limit,
    unit: window.unit === "requests" || window.unit === "images" ? window.unit : "tokens",
    resetAt: Number.isFinite(reset) && reset > 0 ? reset : null,
    updatedAt: Date.now(),
  };
}

/** Context window fill for the active model, or null without a window size. */
export function contextUsage({ tokens, limit }) {
  const total = Number(limit);
  const used = Number(tokens);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(used) || used < 0) {
    return null;
  }
  return {
    source: USAGE_SOURCES.context,
    percent: clampPercent((used / total) * 100),
    used: Math.round(used),
    limit: total,
    unit: "tokens",
    resetAt: null,
    updatedAt: Date.now(),
  };
}

/**
 * Combine every available source for one model. The highest value wins, and
 * every source is kept so the tooltip can show the full picture.
 */
export function evaluateModel({
  providerId,
  header = null,
  quota = null,
  context = null,
} = {}) {
  const sources = [headerUsage(header), quotaUsage(quota), contextUsage(context || {})].filter(
    Boolean
  );
  if (!sources.length) {
    return { providerId, known: false, percent: null, source: null, sources: [] };
  }
  const highest = sources.reduce(
    (best, entry) => (entry.percent > best.percent ? entry : best),
    sources[0]
  );
  return {
    providerId,
    known: true,
    percent: highest.percent,
    source: highest.source,
    sources,
  };
}

/** Add tokens or images to a quota and return the rolled quota. */
export function addQuotaUsage(rawQuota, amount, now = Date.now()) {
  const quota = rollQuota(rawQuota, now);
  const add = Math.max(0, Math.round(Number(amount) || 0));
  return { ...quota, usedTokens: quota.usedTokens + add, lastUsedAt: now };
}

/**
 * Decide whether the active model should move because of the threshold.
 *
 * A threshold of 100 disables threshold switching entirely, so the app behaves
 * exactly as it did before this feature. Unknown usage is allowed as a target,
 * and a candidate that is above the threshold on any known source is skipped.
 */
export function planThresholdSwitch({
  activeId,
  order = [],
  entries = [],
  usages = {},
  threshold = 100,
  cooldowns = {},
  now = Date.now(),
} = {}) {
  const value = clampThreshold(threshold);
  if (value >= 100) return { action: "disabled", threshold: value };
  const configured = entries.filter((entry) => entry && entry.keyStored);
  if (configured.length < 2) return { action: "single", threshold: value };
  const active = entries.find((entry) => entry.providerId === activeId);
  if (!active) return { action: "stay", threshold: value };
  const activeUsage = usages[active.providerId];
  if (!activeUsage || !activeUsage.known) {
    return { action: "stay", threshold: value, reason: "unknown", activeId };
  }
  if (activeUsage.percent < value) {
    return {
      action: "stay",
      threshold: value,
      activeId,
      percent: activeUsage.percent,
      source: activeUsage.source,
    };
  }

  const ranked = rankedProviders(order, entries).filter(
    (entry) =>
      entry.providerId !== active.providerId &&
      entry.keyStored &&
      entry.status !== "rejected" &&
      !coolingDown(entry.providerId, cooldowns, now)
  );
  for (const candidate of ranked) {
    const usage = usages[candidate.providerId];
    if (usage && usage.known && usage.percent >= value) continue;
    return {
      action: "switch",
      threshold: value,
      activeId,
      targetId: candidate.providerId,
      targetEntry: candidate,
      percent: activeUsage.percent,
      source: activeUsage.source,
    };
  }
  return {
    action: "all-above",
    threshold: value,
    activeId,
    percent: activeUsage.percent,
    source: activeUsage.source,
  };
}

/** Short text for the tooltip: every source with its value and update time. */
export function usageLines(usage) {
  if (!usage || !usage.known) return [];
  return usage.sources.map((entry) => ({
    source: entry.source,
    sourceLabelKey: SOURCE_LABEL_KEYS[entry.source] || SOURCE_LABEL_KEYS.quota,
    percent: Math.round(entry.percent),
    used: entry.used,
    limit: entry.limit,
    unit: entry.unit,
    updatedAt: entry.updatedAt || null,
    resetAt: entry.resetAt || null,
  }));
}

export function loadQuotas(raw, unit = "tokens") {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const clean = {};
  for (const [providerId, quota] of Object.entries(source)) {
    if (typeof providerId !== "string" || !providerId || providerId.length > 64) continue;
    if (!quota || typeof quota !== "object") continue;
    clean[providerId] = normalizeQuota(quota, { unit });
  }
  return clean;
}

/** Manual choices pause threshold switching until the user resumes it. */
export function manualOverrideApplies(chat) {
  return Boolean(chat && chat.manualOverride);
}
