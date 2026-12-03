/**
 * Local token estimation.
 *
 * Providers count tokens with their own tokenizers, which are not shipped to
 * the browser. This module gives one shared, deliberately rough estimate so the
 * context meter and the draft counter agree with each other. Nothing here sends
 * text anywhere: it only counts characters and words.
 */

/** Average characters per token for English prose and code mixes. */
export const CHARS_PER_TOKEN = 4;
/** Per message framing cost that chat APIs add around each turn. */
export const MESSAGE_OVERHEAD = 4;

export function estimateTokens(text) {
  const value = String(text == null ? "" : text);
  if (!value.trim()) return 0;
  const chars = Math.ceil(value.length / CHARS_PER_TOKEN);
  const words = value.trim().split(/\s+/).length;
  /* Word count keeps short code snippets from reading as zero. */
  return Math.max(1, Math.ceil((chars + words) / 2));
}

export function estimateMessages(messages) {
  let total = 0;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message.content !== "string") continue;
    total += estimateTokens(message.content) + MESSAGE_OVERHEAD;
  }
  return total;
}

/** Percent used, clamped to 100 so the meter never overflows. */
export function contextPercent(used, limit) {
  const total = Number(limit);
  if (!Number.isFinite(total) || total <= 0) return 0;
  const value = Number(used);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(100, Math.round((value / total) * 100));
}

/**
 * Meter state. The text label always accompanies the colour, so the warning
 * is never carried by colour alone.
 */
export function contextLevel(percent) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  if (value >= 90) return "critical";
  if (value >= 70) return "high";
  return "ok";
}

export function contextMeter({ used, limit }) {
  const percent = contextPercent(used, limit);
  return { used: Math.max(0, Math.round(Number(used) || 0)), limit, percent, level: contextLevel(percent) };
}

export const LEVEL_LABEL_KEYS = Object.freeze({
  ok: "composer.context.ok",
  high: "composer.context.high",
  critical: "composer.context.critical",
});

export function contextLabelKey(level) {
  return LEVEL_LABEL_KEYS[level] || LEVEL_LABEL_KEYS.ok;
}
