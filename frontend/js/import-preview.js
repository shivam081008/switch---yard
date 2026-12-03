/**
 * Import preview.
 *
 * A dropped or picked file is parsed with the same validator as the file
 * picker, then summarized before anything is written. Titles are cleaned to
 * plain text, truncated, and never rendered as markup.
 */
export const ACCEPTED_EXTENSIONS = [".json"];
export const ACCEPTED_TYPES = ["application/json", "text/json", ""];

export function isAcceptableFile(file, { maxBytes = 5 * 1024 * 1024 } = {}) {
  if (!file) return { ok: false, reason: "missing" };
  const name = String(file.name || "").toLowerCase();
  if (name && !ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return { ok: false, reason: "type" };
  }
  const size = Number(file.size);
  if (Number.isFinite(size) && size > maxBytes) return { ok: false, reason: "size" };
  if (file.type && !ACCEPTED_TYPES.includes(String(file.type).toLowerCase())) {
    return { ok: false, reason: "type" };
  }
  return { ok: true };
}

export function cleanTitle(value, max = 80) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function buildImportPreview(chats, { maxTitles = 200 } = {}) {
  const list = Array.isArray(chats) ? chats : [];
  let earliest = 0;
  let latest = 0;
  let messages = 0;
  const titles = [];
  for (const chat of list) {
    messages += Array.isArray(chat.messages) ? chat.messages.length : 0;
    const created = Number(chat.createdAt) || 0;
    const updated = Number(chat.updatedAt) || created;
    if (created && (!earliest || created < earliest)) earliest = created;
    if (updated && updated > latest) latest = updated;
    if (titles.length < maxTitles) {
      titles.push({
        title: cleanTitle(chat.title, 120) || "Untitled",
        messages: Array.isArray(chat.messages) ? chat.messages.length : 0,
      });
    }
  }
  return { chatCount: list.length, messageCount: messages, earliest, latest, titles };
}

export function previewText(preview, t) {
  const range =
    preview.earliest && preview.latest
      ? `${new Date(preview.earliest).toLocaleDateString()} - ${new Date(preview.latest).toLocaleDateString()}`
      : t("import.range.none");
  return t("import.preview.summary", {
    chats: preview.chatCount,
    messages: preview.messageCount,
    range,
  });
}
