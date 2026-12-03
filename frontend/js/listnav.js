/**
 * Keyboard navigation for the chat list: arrows, Home and End, and type-ahead
 * by first letters. Indices are plain numbers so the logic stays testable
 * without a DOM.
 */

export function moveIndex(current, direction, total, { wrap = false } = {}) {
  const count = Math.max(0, Math.round(Number(total) || 0));
  if (!count) return -1;
  const start = Number.isFinite(Number(current)) ? Math.round(Number(current)) : -1;
  let next = start + Math.sign(Number(direction) || 0);
  if (start < 0) next = direction < 0 ? count - 1 : 0;
  if (next < 0) return wrap ? count - 1 : 0;
  if (next >= count) return wrap ? 0 : count - 1;
  return next;
}

export function edgeIndex(edge, total) {
  const count = Math.max(0, Math.round(Number(total) || 0));
  if (!count) return -1;
  return edge === "end" ? count - 1 : 0;
}

/**
 * Type-ahead. `buffer` is the keys typed so far, `titles` the list in order.
 * Repeating the same letter cycles through matching titles.
 */
export function typeAheadIndex(buffer, titles, current = -1) {
  const term = String(buffer || "").toLowerCase();
  if (!term) return -1;
  const list = Array.isArray(titles) ? titles : [];
  const repeated = term.length > 1 && term.split("").every((letter) => letter === term[0]);
  const needle = repeated ? term[0] : term;
  const start = repeated ? Number(current) + 1 : 0;
  for (let offset = 0; offset < list.length; offset += 1) {
    const index = (start + offset + list.length) % list.length;
    const title = String(list[index] || "").toLowerCase();
    if (title.startsWith(needle)) return index;
  }
  return -1;
}

/** Reset the type-ahead buffer after a pause, mirroring desktop lists. */
export function typeAheadAdd(buffer, key, { limit = 20 } = {}) {
  if (!key || key.length !== 1 || !/[a-z0-9 ]/i.test(key)) return buffer;
  return (String(buffer || "") + key.toLowerCase()).slice(-limit);
}

export const LIST_KEYS = Object.freeze(["ArrowUp", "ArrowDown", "Home", "End"]);
