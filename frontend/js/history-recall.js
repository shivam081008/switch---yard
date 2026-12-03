/**
 * Composer history recall, like a terminal.
 *
 * Up walks backwards through the user's own messages in the current chat and
 * Down walks forward. The unsent draft is saved when the walk starts and is put
 * back when the walk moves past the newest entry, so a draft is never lost.
 */

export const MAX_RECALL_ENTRIES = 50;

export function recallEntries(messages, { limit = MAX_RECALL_ENTRIES } = {}) {
  const list = [];
  for (let index = (Array.isArray(messages) ? messages.length : 0) - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user" || typeof message.content !== "string") continue;
    const text = message.content;
    if (!text.trim()) continue;
    if (list[0] === text) continue;
    list.push(text);
    if (list.length >= limit) break;
  }
  return list;
}

export function createHistoryRecall({ messages = [], limit = MAX_RECALL_ENTRIES } = {}) {
  let entries = recallEntries(messages, { limit });
  let index = -1;
  let draft = "";

  return {
    setMessages(nextMessages) {
      entries = recallEntries(nextMessages, { limit });
      index = -1;
      draft = "";
    },
    /** Reset the walk, for example after sending. */
    reset() {
      index = -1;
      draft = "";
    },
    position() {
      return index;
    },
    isRecalling() {
      return index >= 0;
    },
    /**
     * Move back one entry. Returns the value to put in the box, or null when
     * there is nothing older.
     */
    up(currentValue) {
      if (!entries.length) return null;
      if (index === -1) {
        draft = String(currentValue == null ? "" : currentValue);
        index = 0;
        return entries[0];
      }
      if (index >= entries.length - 1) return null;
      index += 1;
      return entries[index];
    },
    /** Move forward one entry, ending at the saved draft. */
    down() {
      if (index === -1) return null;
      if (index === 0) {
        index = -1;
        return draft;
      }
      index -= 1;
      return entries[index];
    },
  };
}

/**
 * Decide whether a keydown should recall history. The cursor must be at the
 * very start (or the box empty), and the user must not be selecting a range.
 */
export function shouldRecall({ key, value, selectionStart, selectionEnd, shiftKey, modifiers }) {
  if (key !== "ArrowUp" && key !== "ArrowDown") return false;
  if (shiftKey || modifiers) return false;
  const start = Number(selectionStart);
  const end = Number(selectionEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  if (start !== end) return false;
  const text = String(value == null ? "" : value);
  if (key === "ArrowUp") return start === 0 || text.length === 0;
  return start === 0;
}
