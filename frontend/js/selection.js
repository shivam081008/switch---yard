/**
 * Quote a selection from a reply into the composer.
 */

export const MAX_QUOTE_CHARS = 4000;

/** Turn selected lines into a Markdown blockquote, trimmed and bounded. */
export function formatQuote(text) {
  const value = String(text == null ? "" : text).replace(/\r\n/g, "\n").trim();
  if (!value) return "";
  return value
    .slice(0, MAX_QUOTE_CHARS)
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
}

/** Append a quote to the existing draft, keeping a blank line between them. */
export function insertQuote(draft, quote) {
  const block = formatQuote(quote);
  if (!block) return String(draft == null ? "" : draft);
  const current = String(draft == null ? "" : draft);
  if (!current.trim()) return `${block}\n`;
  return `${current.replace(/\s+$/, "")}\n\n${block}\n`;
}

/**
 * A selection is quotable when it is inside one reply, has text, and is not
 * inside a control or the composer.
 */
export function isQuotableSelection(selection, { withinReply = false } = {}) {
  if (!selection) return false;
  const text = String(selection.toString() || "").trim();
  if (!text) return false;
  if (text.length > MAX_QUOTE_CHARS * 2) return false;
  return Boolean(withinReply);
}
