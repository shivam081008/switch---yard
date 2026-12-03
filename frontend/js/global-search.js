/**
 * Cross-chat message search.
 *
 * The Chats page already filters by title or message text; this module
 * finds the actual matching messages so results can show a snippet and
 * jump straight to the message. Search is case- and accent-insensitive,
 * runs over the chats already in memory (no index to keep in sync), and
 * is capped so a long history stays fast.
 *
 * A result carries the snippet plus the match offset inside it, so the
 * UI can highlight with real <mark> nodes instead of injecting HTML.
 */
export const MIN_SEARCH_QUERY = 2;
export const MAX_SEARCH_RESULTS = 50;
export const MAX_MATCHES_PER_CHAT = 3;
export const SNIPPET_BEFORE = 60;
export const SNIPPET_AFTER = 100;

function foldText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function snippetFor(content, matchAt, matchLength) {
  const text = String(content || "");
  const start = Math.max(0, matchAt - SNIPPET_BEFORE);
  const end = Math.min(text.length, matchAt + matchLength + SNIPPET_AFTER);
  let snippet = text.slice(start, end);
  let offset = matchAt - start;
  if (start > 0) {
    snippet = `…${snippet}`;
    offset += 1;
  }
  if (end < text.length) snippet = `${snippet}…`;
  return { snippet, matchStart: offset, matchLength };
}

/**
 * Search chats for a query. Returns matches ordered by chat recency,
 * with title matches first inside each chat.
 */
export function searchChats(chats, query, { limit = MAX_SEARCH_RESULTS } = {}) {
  const term = foldText(query).trim();
  if (term.length < MIN_SEARCH_QUERY) return [];
  const results = [];
  const ordered = [...(Array.isArray(chats) ? chats : [])].sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
  );
  for (const chat of ordered) {
    if (!chat || !Array.isArray(chat.messages)) continue;
    if (results.length >= limit) break;
    const chatResults = [];
    const foldedTitle = foldText(chat.title);
    const titleAt = foldedTitle.indexOf(term);
    if (titleAt !== -1) {
      chatResults.push({
        chatId: chat.id,
        title: chat.title || "",
        messageId: null,
        role: null,
        snippet: chat.title || "",
        matchStart: titleAt,
        matchLength: term.length,
        titleMatch: true,
      });
    }
    for (const message of chat.messages) {
      if (chatResults.length >= MAX_MATCHES_PER_CHAT) break;
      if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
      const content = String(message.content || "");
      const at = foldText(content).indexOf(term);
      if (at === -1) continue;
      const { snippet, matchStart, matchLength } = snippetFor(content, at, term.length);
      chatResults.push({
        chatId: chat.id,
        title: chat.title || "",
        messageId: message.id,
        role: message.role,
        snippet,
        matchStart,
        matchLength,
        titleMatch: false,
      });
    }
    for (const result of chatResults) {
      if (results.length >= limit) break;
      results.push(result);
    }
  }
  return results;
}
