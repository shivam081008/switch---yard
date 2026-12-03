/**
 * Settings-only transfer.
 *
 * Carries display, language, theme, accent, shortcuts, fallback order, model
 * options and provider notes. It never includes keys or chats.
 */
import { ImportError, defaultSettings, migrateSettings, normalizeSettings } from "./storage.js";
import { normalizeNotes } from "./provider-notes.js";

export const SETTINGS_EXPORT_KIND = "switchyard-settings";

const DISPLAY_FIELDS = [
  "theme",
  "language",
  "replyLanguage",
  "fontSize",
  "chatWidth",
  "compact",
  "dyslexiaFont",
  "accent",
  "lineSpacing",
  "letterSpacing",
  "autoLockMinutes",
  "tabTitleStatus",
  "codeWrap",
  "codeLineNumbers",
  "showTimestamps",
  "hideKeyHint",
  "keyWarning",
  "hintsEnabled",
  "seenHints",
  "notificationSound",
  "notificationDesktop",
  "notificationVolume",
  "sidebarWidth",
  "sidebarCollapsed",
];

export function buildSettingsExport(settings, presets = [], now = Date.now()) {
  const normalized = normalizeSettings(settings || defaultSettings());
  const payload = {
    app: SETTINGS_EXPORT_KIND,
    schemaVersion: normalized.version,
    exportedAt: new Date(now).toISOString(),
    settings: {},
    presets: [],
  };
  payload.settings.version = normalized.version;
  for (const field of DISPLAY_FIELDS) payload.settings[field] = normalized[field];
  payload.settings.fallbackOrder = normalized.fallbackOrder.slice();
  payload.settings.perModelOptions = JSON.parse(JSON.stringify(normalized.perModelOptions || {}));
  payload.settings.globalOptions = { ...normalized.globalOptions };
  payload.settings.shortcuts = { ...normalized.shortcuts };
  payload.settings.providerNotes = normalizeNotes(normalized.providerNotes);
  payload.presets = (Array.isArray(presets) ? presets : [])
    .filter((preset) => preset && typeof preset.name === "string" && typeof preset.prompt === "string")
    .slice(0, 50)
    .map((preset) => ({ id: String(preset.id || "").slice(0, 64), name: preset.name.slice(0, 60), prompt: preset.prompt.slice(0, 8000) }));
  return JSON.stringify(payload, null, 2);
}

/**
 * Parse and migrate a settings file. Throws ImportError with a readable
 * message when the file is not a settings export.
 */
export function parseSettingsImport(text) {
  if (typeof text !== "string" || !text.trim()) throw new ImportError("The file is empty.");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ImportError("The file is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ImportError("The file is not a settings export.");
  }
  if (parsed.app !== SETTINGS_EXPORT_KIND) {
    throw new ImportError("The file is not a settings export.");
  }
  if (parsed.chats !== undefined) throw new ImportError("A settings export never contains chats.");
  if (!parsed.settings || typeof parsed.settings !== "object") {
    throw new ImportError("The file has no settings block.");
  }
  const settings = migrateSettings(parsed.settings);
  const presets = [];
  if (Array.isArray(parsed.presets)) {
    for (const item of parsed.presets.slice(0, 50)) {
      if (!item || typeof item.name !== "string" || typeof item.prompt !== "string") continue;
      const name = item.name.trim().slice(0, 60);
      const prompt = item.prompt.trim().slice(0, 8000);
      if (!name || !prompt) continue;
      presets.push({ id: String(item.id || "").slice(0, 64), name, prompt });
    }
  }
  return { settings, presets };
}

/** Fields whose value would change, for the confirmation preview. */
export function settingsDiff(current, incoming) {
  const before = normalizeSettings(current);
  const after = normalizeSettings(incoming);
  const changed = [];
  for (const field of DISPLAY_FIELDS) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      changed.push({ field, labelKey: `settings.field.${field}`, before: before[field], after: after[field] });
    }
  }
  for (const field of ["fallbackOrder", "perModelOptions", "globalOptions", "shortcuts", "providerNotes"]) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      changed.push({ field, labelKey: `settings.field.${field}` });
    }
  }
  return changed;
}

/**
 * Apply an imported settings block without touching keys, chats or the vault
 * storage mode.
 */
export function mergeImportedSettings(current, incoming) {
  const before = normalizeSettings(current);
  const after = normalizeSettings(incoming);
  return normalizeSettings({
    ...after,
    keyStorageMode: before.keyStorageMode,
    walkthroughDone: before.walkthroughDone,
  });
}
