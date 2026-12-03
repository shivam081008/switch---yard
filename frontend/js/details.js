/**
 * Response details for assistant messages.
 *
 * These values are measured in the browser while the reply streams and stored
 * on the message so they survive a reload and an export. Keys are never part of
 * this record.
 */
import { estimateTokens } from "./tokens.js";

export const DETAIL_FIELDS = Object.freeze([
  "provider",
  "model",
  "firstTokenMs",
  "totalMs",
  "promptTokens",
  "replyTokens",
  "autoSwitch",
  "imageCount",
  "switchReason",
]);

export const SWITCH_REASONS = Object.freeze([
  "threshold",
  "rate limit",
  "quota",
  "outage",
  "manual",
]);

const REASON_LABEL_KEYS = Object.freeze({
  threshold: "details.reason.threshold",
  "rate limit": "details.reason.rateLimit",
  quota: "details.reason.quota",
  outage: "details.reason.outage",
  manual: "details.reason.manual",
});

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

export function normalizeDetails(raw) {
  if (!raw || typeof raw !== "object") return null;
  const details = {
    provider: typeof raw.provider === "string" ? raw.provider.slice(0, 64) : null,
    model: typeof raw.model === "string" ? raw.model.slice(0, 128) : null,
    firstTokenMs: positive(raw.firstTokenMs),
    totalMs: positive(raw.totalMs),
    promptTokens: positive(raw.promptTokens),
    replyTokens: positive(raw.replyTokens),
    autoSwitch: Boolean(raw.autoSwitch),
    imageCount: positive(raw.imageCount),
    switchReason: SWITCH_REASONS.includes(raw.switchReason) ? raw.switchReason : null,
  };
  const hasValue = DETAIL_FIELDS.some((field) =>
    field === "autoSwitch" ? details.autoSwitch : details[field] !== null
  );
  return hasValue ? details : null;
}

/** Measure a finished turn. Started at the moment the request was sent. */
export function buildDetails({
  provider,
  model,
  startedAt,
  firstTokenAt,
  finishedAt = Date.now(),
  promptText,
  replyText,
  autoSwitch = false,
}) {
  return normalizeDetails({
    provider,
    model,
    firstTokenMs: firstTokenAt ? firstTokenAt - startedAt : null,
    totalMs: finishedAt - startedAt,
    promptTokens: promptText ? estimateTokens(promptText) : null,
    replyTokens: replyText ? estimateTokens(replyText) : null,
    autoSwitch,
  });
}

/** 0:42 or 1.2 s, short enough for a details row. */
export function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return "";
  if (value < 1000) return `${Math.round(value)} ms`;
  const seconds = value / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!minutes) return `${whole} s`;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** Rows for the details panel, with translation keys for the labels. */
export function detailRows(details) {
  if (!details) return [];
  const rows = [];
  if (details.model) rows.push({ labelKey: "details.model", value: details.model });
  if (details.provider) rows.push({ labelKey: "details.provider", value: details.provider });
  if (details.firstTokenMs !== null) {
    rows.push({ labelKey: "details.firstToken", value: formatDuration(details.firstTokenMs) });
  }
  if (details.totalMs !== null) {
    rows.push({ labelKey: "details.totalTime", value: formatDuration(details.totalMs) });
  }
  if (details.promptTokens !== null) {
    rows.push({ labelKey: "details.promptTokens", value: `~${details.promptTokens}` });
  }
  if (details.replyTokens !== null) {
    rows.push({ labelKey: "details.replyTokens", value: `~${details.replyTokens}` });
  }
  if (details.autoSwitch) rows.push({ labelKey: "details.autoSwitch", value: "" });
  if (details.switchReason) {
    rows.push({
      labelKey: "details.switchReason",
      value: details.switchReason,
      valueKey: DETAIL_REASON_LABEL_KEYS[details.switchReason] || null,
    });
  }
  if (details.imageCount !== null) {
    rows.push({ labelKey: "details.imageCount", value: String(details.imageCount) });
  }
  return rows;
}

const DETAIL_REASON_LABEL_KEYS = REASON_LABEL_KEYS;
