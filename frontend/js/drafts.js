/**
 * Draft autosave.
 *
 * The unsent text of each chat is kept in local storage, keyed by chat id, and
 * restored when that chat is opened. A debounce keeps writes to about one per
 * half second while typing. The new chat composer uses a separate key so a
 * draft is not lost when the first message creates the chat.
 */
export const DRAFTS_KEY = "switchyard.drafts";
export const DRAFT_DEBOUNCE_MS = 500;
export const NEW_CHAT_DRAFT = "new";

/** Debounce that exposes flush and cancel, so a page can save before leaving. */
export function debounce(fn, wait = DRAFT_DEBOUNCE_MS) {
  let timer = null;
  let pending = null;
  const run = () => {
    timer = null;
    if (pending === null) return;
    const value = pending;
    pending = null;
    fn(value);
  };
  const wrapped = (value) => {
    pending = value;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(run, Math.max(0, Number(wait) || 0));
  };
  wrapped.flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    run();
  };
  wrapped.cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
  };
  wrapped.pending = () => pending;
  return wrapped;
}

function readAll(area) {
  const raw = area.get(DRAFTS_KEY, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

/** Drafts are capped so a very long draft cannot grow storage without bound. */
export function createDraftStore(area, { maxChars = 200000, maxDrafts = 200 } = {}) {
  return {
    get(chatId) {
      const text = readAll(area)[String(chatId)];
      return typeof text === "string" ? text : "";
    },
    set(chatId, text) {
      const value = String(text || "");
      const all = readAll(area);
      const key = String(chatId);
      if (!value.trim()) {
        delete all[key];
        area.set(DRAFTS_KEY, all);
        return "";
      }
      all[key] = value.slice(0, maxChars);
      const keys = Object.keys(all);
      if (keys.length > maxDrafts) {
        for (const stale of keys.slice(0, keys.length - maxDrafts)) delete all[stale];
      }
      area.set(DRAFTS_KEY, all);
      return all[key];
    },
    clear(chatId) {
      const all = readAll(area);
      delete all[String(chatId)];
      area.set(DRAFTS_KEY, all);
    },
    move(fromId, toId) {
      const all = readAll(area);
      if (typeof all[String(fromId)] !== "string") return "";
      all[String(toId)] = all[String(fromId)];
      delete all[String(fromId)];
      area.set(DRAFTS_KEY, all);
      return all[String(toId)];
    },
    size() {
      return Object.keys(readAll(area)).length;
    },
  };
}
