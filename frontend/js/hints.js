/**
 * One-time hints for features a user meets for the first time. Each hint is
 * shown once, is dismissible, never blocks interaction, and is announced
 * politely. They can be turned off or reset in Settings.
 */

export const HINT_IDS = Object.freeze([
  "palette",
  "contextMeter",
  "slash",
  "pin",
  "keyHint",
  "multitab",
]);

export const HINT_MAX_SEEN = HINT_IDS.length + 10;

export function normalizeSeenHints(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = [];
  for (const id of raw) {
    if (typeof id !== "string" || !id) continue;
    if (seen.includes(id)) continue;
    seen.push(id.slice(0, 40));
    if (seen.length >= HINT_MAX_SEEN) break;
  }
  return seen;
}

export function shouldShowHint(id, { enabled = true, seen = [] } = {}) {
  if (!enabled) return false;
  if (!HINT_IDS.includes(id)) return false;
  return !normalizeSeenHints(seen).includes(id);
}

export function markHintSeen(seen, id) {
  const list = normalizeSeenHints(seen);
  if (list.includes(id)) return list;
  return normalizeSeenHints([...list, id]);
}

export function resetHints() {
  return [];
}

export function hintTitleKey(id) {
  return `hint.${id}.title`;
}

export function hintBodyKey(id) {
  return `hint.${id}.body`;
}
