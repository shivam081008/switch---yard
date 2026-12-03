/**
 * Short local notes on a provider card, such as "free tier resets daily".
 * Plain text, length limited, part of the settings export, never sent to the
 * server.
 */

export const NOTES_KEY = "switchyard.providerNotes";
export const MAX_NOTE_LENGTH = 200;
export const MAX_NOTE_PROVIDERS = 40;

/** Strip control characters and collapse newlines: a note is one short line. */
export function cleanNote(value) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NOTE_LENGTH);
}

export function normalizeNotes(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  let count = 0;
  for (const [providerId, value] of Object.entries(raw)) {
    if (count >= MAX_NOTE_PROVIDERS) break;
    if (typeof providerId !== "string" || !providerId || providerId.length > 80) continue;
    if (typeof value !== "string") continue;
    const note = cleanNote(value);
    if (!note) continue;
    clean[providerId] = note;
    count += 1;
  }
  return clean;
}

export function setNote(notes, providerId, value) {
  const next = { ...notes };
  const note = cleanNote(value);
  if (note) next[providerId] = note;
  else delete next[providerId];
  return normalizeNotes(next);
}
