/**
 * Settings search.
 *
 * Every settings control has one index entry with a translation key, extra
 * keyword keys and a tab id. The search uses the same scorer as the palette.
 */
import { fuzzyScore } from "./palette.js";

export const SETTINGS_INDEX = Object.freeze([
  { id: "api-keys", tab: "keys", labelKey: "settings.search.keys", keywords: "provider key api token model" },
  { id: "custom-apis", tab: "keys", labelKey: "settings.search.custom", keywords: "custom endpoint base url gateway" },
  { id: "appearance-theme", tab: "appearance", labelKey: "settings.search.theme", keywords: "light dark system contrast colour" },
  { id: "appearance-accent", tab: "appearance", labelKey: "settings.search.accent", keywords: "accent color green blue orange red teal slate" },
  { id: "appearance-font", tab: "appearance", labelKey: "settings.search.font", keywords: "font dyslexia readable text size" },
  { id: "appearance-size", tab: "appearance", labelKey: "settings.search.size", keywords: "font size text scale" },
  { id: "appearance-width", tab: "appearance", labelKey: "settings.search.width", keywords: "chat width column narrow wide" },
  { id: "appearance-compact", tab: "appearance", labelKey: "settings.search.compact", keywords: "compact spacing dense" },
  { id: "display-language", tab: "appearance", labelKey: "settings.search.language", keywords: "language translation locale" },
  { id: "tab-title", tab: "appearance", labelKey: "settings.search.tabTitle", keywords: "tab title status background" },
  { id: "behaviour-auto-switch", tab: "fallback", labelKey: "settings.search.autoSwitch", keywords: "automatic switch failover" },
  { id: "behaviour-cooldown", tab: "fallback", labelKey: "settings.search.cooldown", keywords: "cooldown minutes rate limit" },
  { id: "behaviour-order", tab: "fallback", labelKey: "settings.search.order", keywords: "fallback order ranking" },
  { id: "api-mode", tab: "data", labelKey: "settings.search.keyStorage", keywords: "key storage passphrase local session" },
  { id: "autolock", tab: "data", labelKey: "settings.search.autolock", keywords: "lock timeout inactivity passphrase" },
  { id: "behaviour-system", tab: "model", labelKey: "settings.search.systemPrompt", keywords: "system prompt instructions" },
  { id: "behaviour-temperature", tab: "model", labelKey: "settings.search.temperature", keywords: "temperature randomness" },
  { id: "behaviour-max-tokens", tab: "model", labelKey: "settings.search.maxTokens", keywords: "max tokens length answer" },
  { id: "data-export", tab: "data", labelKey: "settings.search.export", keywords: "export backup download json" },
  { id: "data-import", tab: "data", labelKey: "settings.search.import", keywords: "import restore upload" },
  { id: "data-delete", tab: "data", labelKey: "settings.search.deleteAll", keywords: "delete all data reset clear trash" },
  { id: "shortcuts", tab: "shortcuts", labelKey: "settings.search.shortcuts", keywords: "keyboard shortcut remap keys" },
  { id: "about", tab: "data", labelKey: "settings.search.about", keywords: "version about release" },
]);

export function searchSettings(query, { t = (key) => key, index = SETTINGS_INDEX } = {}) {
  const needle = String(query || "").trim();
  if (!needle) return index.slice();
  return index
    .map((entry) => {
      const label = t(entry.labelKey);
      const score = Math.max(fuzzyScore(needle, label) * 2, fuzzyScore(needle, entry.keywords));
      return { entry, score };
    })
    .filter((row) => row.score > 0)
    .sort((left, right) => right.score - left.score || left.entry.id.localeCompare(right.entry.id))
    .map((row) => row.entry);
}
