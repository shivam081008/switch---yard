/**
 * Keyboard shortcuts: parsing, formatting, matching and conflict checks.
 *
 * A shortcut is stored as a string such as "Ctrl+Shift+K". Matching compares
 * the modifier state and either the physical code or the produced key, so a
 * non US layout still reaches the same command.
 */
export const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Meta"];

export const RESERVED = Object.freeze({
  "Ctrl+T": "shortcut.reserved.newTab",
  "Ctrl+W": "shortcut.reserved.closeTab",
  "Ctrl+N": "shortcut.reserved.newWindow",
  "Ctrl+Shift+N": "shortcut.reserved.incognito",
  "Ctrl+Tab": "shortcut.reserved.nextTab",
  "Ctrl+Shift+Tab": "shortcut.reserved.previousTab",
  "Ctrl+R": "shortcut.reserved.reload",
  F5: "shortcut.reserved.reload",
  "Ctrl+L": "shortcut.reserved.addressBar",
  "Alt+F4": "shortcut.reserved.closeWindow",
  "Ctrl+Shift+Delete": "shortcut.reserved.clearBrowsingData",
});

const CODE_KEYS = {
  Backspace: "Backspace",
  Delete: "Delete",
  Enter: "Enter",
  Escape: "Escape",
  Space: "Space",
  Tab: "Tab",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Slash: "/",
  Backslash: "\\",
  Comma: ",",
  Period: ".",
  Minus: "-",
  Equal: "=",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backquote: "`",
};

function keyFromCode(code) {
  if (!code) return "";
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F[0-9]{1,2}$/.test(code)) return code;
  return CODE_KEYS[code] || "";
}

function normalizeKey(key) {
  if (!key) return "";
  if (key.length === 1) return key.toUpperCase();
  if (key === "Esc") return "Escape";
  if (key === " ") return "Space";
  return key;
}

/** Build a shortcut string from a keyboard event. */
export function shortcutFromEvent(event) {
  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");
  let key = normalizeKey(event.key);
  if (["Control", "Alt", "Shift", "Meta"].includes(key)) return "";
  if (!key || key === "Unidentified") key = keyFromCode(event.code);
  if (!key) return "";
  parts.push(key === " " ? "Space" : key);
  return parts.join("+");
}

export function parseShortcut(text) {
  const parts = String(text || "")
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  const result = { ctrl: false, alt: false, shift: false, meta: false, key: "" };
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control") result.ctrl = true;
    else if (lower === "alt" || lower === "option") result.alt = true;
    else if (lower === "shift") result.shift = true;
    else if (lower === "meta" || lower === "cmd" || lower === "command") result.meta = true;
    else result.key = normalizeKey(part);
  }
  return result;
}

export function formatShortcut(text) {
  const parsed = parseShortcut(text);
  const parts = [];
  if (parsed.ctrl) parts.push("Ctrl");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  if (parsed.meta) parts.push("Meta");
  if (parsed.key) parts.push(parsed.key);
  return parts.join("+");
}

export function matchShortcut(event, shortcut) {
  const parsed = parseShortcut(shortcut);
  if (!parsed.key) return false;
  if (Boolean(event.ctrlKey) !== parsed.ctrl) return false;
  if (Boolean(event.altKey) !== parsed.alt) return false;
  if (Boolean(event.shiftKey) !== parsed.shift) return false;
  if (Boolean(event.metaKey) !== parsed.meta) return false;
  const key = normalizeKey(event.key);
  if (key === parsed.key) return true;
  const fromCode = keyFromCode(event.code);
  return Boolean(fromCode) && fromCode === parsed.key;
}

/** Shortcut strings use Ctrl for Control on every platform in the interface. */
export function isReserved(shortcut) {
  return Boolean(RESERVED[formatShortcut(shortcut)]);
}

/**
 * Conflicts are reported with the command id that already owns the shortcut.
 * The command being remapped is ignored so a command can keep its own key.
 */
export function findConflict(shortcut, commands, ignoreId = "") {
  const formatted = formatShortcut(shortcut);
  if (!formatted) return null;
  for (const command of commands) {
    if (!command || command.id === ignoreId || !command.shortcut) continue;
    if (formatShortcut(command.shortcut) === formatted) {
      return { kind: "command", id: command.id, label: command.label || command.id };
    }
  }
  if (RESERVED[formatted]) return { kind: "reserved", id: formatted, label: RESERVED[formatted] };
  return null;
}

/** Apply saved overrides to the registry entries. */
export function applyOverrides(commands, overrides) {
  const map = overrides && typeof overrides === "object" ? overrides : {};
  return commands.map((command) => {
    const override = map[command.id];
    return override === undefined
      ? command
      : { ...command, shortcut: typeof override === "string" ? formatShortcut(override) : "" };
  });
}

export function setOverride(overrides, id, shortcut) {
  const next = { ...(overrides || {}) };
  delete next[id];
  const formatted = formatShortcut(shortcut);
  if (formatted) next[id] = formatted;
  return next;
}

export function commandForEvent(event, commands) {
  for (const command of commands) {
    if (command && command.shortcut && matchShortcut(event, command.shortcut)) return command;
  }
  return null;
}
