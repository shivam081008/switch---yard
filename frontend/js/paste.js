/**
 * Long paste handling.
 *
 * A large paste is collapsed in the composer into a labelled block. The full
 * text stays the value that is sent, saved as a draft and counted by the token
 * estimate; only the visible box is shortened.
 */

export const PASTE_THRESHOLD = 3000;

export function shouldCollapse(text, { threshold = PASTE_THRESHOLD } = {}) {
  return String(text == null ? "" : text).length > threshold;
}

export function firstLineOf(text) {
  const line = String(text == null ? "" : text)
    .split(/\r?\n/)
    .find((part) => part.trim().length > 0);
  return line ? line.trim().slice(0, 120) : "";
}

/**
 * Describe a collapsed paste. Returns null for text that stays as it is.
 * The caller keeps `text` as the real value.
 */
export function summarizePaste(text, { threshold = PASTE_THRESHOLD } = {}) {
  const value = String(text == null ? "" : text);
  if (!shouldCollapse(value, { threshold })) return null;
  return {
    text: value,
    length: value.length,
    lines: value.split(/\r?\n/).length,
    firstLine: firstLineOf(value),
  };
}

/** The single line shown inside the collapsed block. */
export function collapsedLabel(summary) {
  if (!summary) return "";
  return `${summary.firstLine || ""}`.trim();
}

/**
 * Selection inside the collapsed block: the block behaves as one item, so an
 * arrow key at the start moves the caret around it rather than into it.
 */
export function isCollapsedValue(value, summary) {
  return Boolean(summary) && String(value) === summary.text;
}
