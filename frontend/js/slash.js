/**
 * Slash commands in the composer.
 *
 * The list is a view over the command registry: only commands that appear in
 * SLASH_COMMANDS can be typed. The slash text is never sent as a chat message;
 * choosing an entry runs the command and clears the box.
 */

export const SLASH_COMMANDS = Object.freeze([
  { id: "model.switch", name: "model" },
  { id: "chat.new", name: "new" },
  { id: "image.mode", name: "image" },
  { id: "image.textMode", name: "text" },
  { id: "chat.clear", name: "clear" },
  { id: "privacy.lockNow", name: "lock" },
  { id: "theme.system", name: "theme" },
  { id: "data.exportChat", name: "export" },
  { id: "draft.convert", name: "convert" },
]);

/** True when the box holds only a slash query, so a chat send must not run. */
export function isSlashQuery(text) {
  const value = String(text == null ? "" : text);
  if (!value.startsWith("/")) return false;
  if (value.includes("\n")) return false;
  return /^\/[A-Za-z-]*$/.test(value);
}

export function slashQuery(text) {
  if (!isSlashQuery(text)) return null;
  return String(text).slice(1).toLowerCase();
}

/** Registry commands that match the typed query, in registry order. */
export function slashItems(commands, query) {
  const term = String(query == null ? "" : query).toLowerCase();
  const byId = new Map((Array.isArray(commands) ? commands : []).map((entry) => [entry.id, entry]));
  const items = [];
  for (const slash of SLASH_COMMANDS) {
    const entry = byId.get(slash.id);
    if (!entry) continue;
    if (term && !slash.name.startsWith(term)) continue;
    items.push({ id: entry.id, name: slash.name, label: entry.label || entry.id, entry });
  }
  return items;
}

/** Resolve one slash name to a registry command id. */
export function findSlash(name) {
  const term = String(name == null ? "" : name).replace(/^\//, "").toLowerCase();
  const match = SLASH_COMMANDS.find((entry) => entry.name === term);
  return match ? match.id : null;
}

/**
 * Parse a complete slash line such as "/model" or "/theme dark". Unknown names
 * return null so the text is treated as an ordinary message.
 */
export function parseSlash(text) {
  const value = String(text == null ? "" : text).trim();
  if (!value.startsWith("/")) return null;
  const [head, ...rest] = value.split(/\s+/);
  const id = findSlash(head);
  if (!id) return null;
  return { id, name: head.slice(1).toLowerCase(), args: rest };
}
