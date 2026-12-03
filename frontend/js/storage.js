/**
 * Browser storage: settings, encrypted keys, chats, export and import.
 *
 * Nothing here talks to a server. Keys never appear in an export and are only
 * persisted in the mode the user picked. Chat records follow the shapes in the
 * README and every stored record is validated on the way in and out.
 */
import { APP_CONFIG } from "./config.js";
import { VaultError, decryptJson, encryptJson } from "./crypto.js";
import { FONT_SIZES, CHAT_WIDTHS, LINE_SPACINGS, LETTER_SPACINGS, normalizeDisplay } from "./display.js";
import { LANGUAGE_CODES } from "./i18n.js";
import { DEFAULT_ACCENT, normalizeAccent } from "./appearance.js";
import { normalizeLockMinutes } from "./autolock.js";
import { DRAFTS_KEY } from "./drafts.js";
import { TRASH_KEY } from "./trash.js";
import { PRESETS_KEY } from "./presets.js";
import { DIAGNOSTICS_KEY } from "./diagnostics.js";
import { CODE_PREFS_KEY } from "./codeblocks.js";
import { KEY_META_KEY, normalizeKeyMeta } from "./keymeta.js";
import { NOTES_KEY, normalizeNotes } from "./provider-notes.js";
import { normalizeSeenHints } from "./hints.js";
import { clampVolume } from "./notifications.js";
import { clampSidebarWidth } from "./sidebar.js";
import { normalizeDetails } from "./details.js";
import { normalizeUsageRates, normalizeSpendAlert } from "./usage-history.js";
import { clampThreshold, loadQuotas } from "./usage.js";
import { normalizeImageOptions } from "./image-options.js";

export const SETTINGS_KEY = "switchyard.settings";
export const KEYS_KEY = "switchyard.keys";
export const SESSION_KEYS_KEY = "switchyard.keys.session";
export const VAULT_KEY = "switchyard.keys.vault";
export const COOLDOWN_KEY = "switchyard.cooldowns";
export const REJECTED_KEY = "switchyard.rejected";
export const CHATS_KEY = "switchyard.chats";
export const PROVIDERS_KEY = "switchyard.providers";
export const ACTIVE_MODEL_KEY = "switchyard.activeModel";
export const ACTIVE_CHAT_KEY = "switchyard.activeChat";
export const THEME_KEY = "switchyard.theme";
export const PALETTE_RECENT_KEY = "switchyard.palette.recent";
export const WALKTHROUGH_PROGRESS_KEY = "switchyard.walkthrough.progress";

export const SETTINGS_VERSION = APP_CONFIG.schemaVersion;
export const CHAT_ROLES = Object.freeze(["user", "assistant", "system-note"]);
export const KEY_STORAGE_MODES = Object.freeze(["local", "passphrase", "session"]);

export class ImportError extends Error {
  constructor(message) {
    super(message);
    this.name = "ImportError";
  }
}

let fallbackLocal = null;
let fallbackSession = null;

export function memoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    key(index) {
      return Array.from(map.keys())[index] || null;
    },
    get length() {
      return map.size;
    },
  };
}

export function getLocalStorage() {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch (error) {
    /* storage blocked by the browser, use memory */
  }
  if (!fallbackLocal) fallbackLocal = memoryStorage();
  return fallbackLocal;
}

export function getSessionStorage() {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch (error) {
    /* storage blocked by the browser, use memory */
  }
  if (!fallbackSession) fallbackSession = memoryStorage();
  return fallbackSession;
}

export function createJsonArea(storage) {
  return {
    storage,
    getRaw(key) {
      try {
        return storage.getItem(key);
      } catch (error) {
        return null;
      }
    },
    setRaw(key, value) {
      try {
        storage.setItem(key, value);
        return true;
      } catch (error) {
        return false;
      }
    },
    get(key, fallback) {
      const raw = this.getRaw(key);
      if (raw === null || raw === undefined) return fallback;
      try {
        return JSON.parse(raw);
      } catch (error) {
        return fallback;
      }
    },
    set(key, value) {
      return this.setRaw(key, JSON.stringify(value));
    },
    remove(key) {
      try {
        storage.removeItem(key);
      } catch (error) {
        /* nothing to remove */
      }
    },
  };
}

export function defaultSettings() {
  return {
    version: SETTINGS_VERSION,
    theme: "system",
    autoSwitch: true,
    cooldownMinutes: 5,
    fallbackOrder: [],
    keyStorageMode: "local",
    globalOptions: { temperature: 0.7, maxTokens: 1024, systemPrompt: "" },
    perModelOptions: {},
    language: "auto",
    replyLanguage: "auto",
    fontSize: "default",
    chatWidth: "default",
    compact: false,
    walkthroughDone: false,
    autoLockMinutes: 15,
    tabTitleStatus: true,
    dyslexiaFont: false,
    accent: DEFAULT_ACCENT,
    shortcuts: {},
    codeWrap: false,
    codeLineNumbers: false,
    lineSpacing: "default",
    letterSpacing: "default",
    showTimestamps: true,
    hideKeyHint: false,
    keyWarning: true,
    hintsEnabled: true,
    seenHints: [],
    notificationSound: false,
    notificationDesktop: false,
    notificationVolume: 0.4,
    sidebarWidth: 264,
    sidebarCollapsed: false,
    providerNotes: {},
    autoSwitchThresholdPercent: 100,
    providerQuotas: {},
    imageQuotas: {},
    imageFallbackOrder: [],
    imageOptions: {},
    imageModels: {},
    customImageBaseUrl: "",
    imageStorageLimit: APP_CONFIG.defaultImageStorageLimit,
    imageMaxBytes: APP_CONFIG.maxImageBytes,
    embedImageMetadata: false,
    snapshotsIncludeImages: false,
    usageRates: {},
    spendAlertUsd: 0,
  };
}

function normalizeImageOptionsMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== "string" || !key || key.length > 200) continue;
    if (!value || typeof value !== "object") continue;
    clean[key] = normalizeImageOptions(value);
    count += 1;
    if (count >= 200) break;
  }
  return clean;
}

function normalizeImageModels(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  for (const [providerId, model] of Object.entries(raw)) {
    if (typeof providerId !== "string" || !providerId || providerId.length > 64) continue;
    if (typeof model !== "string" || !model.trim()) continue;
    clean[providerId] = model.trim().slice(0, 128);
  }
  return clean;
}

function normalizeIdList(raw) {
  if (!Array.isArray(raw)) return [];
  const clean = [];
  for (const value of raw) {
    if (typeof value !== "string" || !value || value.length > 64) continue;
    if (clean.includes(value)) continue;
    clean.push(value);
    if (clean.length >= 4) break;
  }
  return clean;
}

function clampNumber(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

function cleanText(value, maxLength, fallback = "") {
  if (typeof value !== "string") return fallback;
  return value.slice(0, maxLength);
}

function normalizeOptions(raw, base) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    temperature: clampNumber(source.temperature, 0, 2, base.temperature),
    maxTokens: Math.round(clampNumber(source.maxTokens, 1, 32000, base.maxTokens)),
    systemPrompt: cleanText(source.systemPrompt, 16000, base.systemPrompt),
  };
}

function normalizeShortcutOverrides(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  for (const [id, value] of Object.entries(raw)) {
    if (typeof id !== "string" || !id || id.length > 80) continue;
    if (typeof value !== "string" || !value.trim()) continue;
    clean[id] = value.trim().slice(0, 40);
  }
  return clean;
}

const SETTINGS_MIGRATIONS = {
  1: (settings) => ({
    ...settings,
    version: 2,
    globalOptions: normalizeOptions(settings.globalOptions, {
      temperature: 0.7,
      maxTokens: 1024,
      systemPrompt: "",
    }),
    perModelOptions: {},
  }),
  2: (settings) => ({
    ...settings,
    version: 3,
    globalOptions: normalizeOptions(settings.globalOptions, {
      temperature: 0.7,
      maxTokens: 1024,
      systemPrompt: "",
    }),
    perModelOptions: settings.perModelOptions || {},
  }),
  3: (settings) => ({
    ...settings,
    version: 4,
    language: "auto",
    fontSize: "default",
    chatWidth: "default",
    compact: false,
    walkthroughDone: false,
  }),
  4: (settings) => ({
    ...settings,
    version: 5,
    autoLockMinutes: settings.autoLockMinutes || 15,
    tabTitleStatus: settings.tabTitleStatus !== false,
    dyslexiaFont: Boolean(settings.dyslexiaFont),
    accent: settings.accent || DEFAULT_ACCENT,
    shortcuts: settings.shortcuts || {},
    codeWrap: Boolean(settings.codeWrap),
    codeLineNumbers: Boolean(settings.codeLineNumbers),
  }),
  6: (settings) => ({
    ...settings,
    version: 7,
    autoSwitchThresholdPercent:
      settings.autoSwitchThresholdPercent === undefined
        ? 100
        : settings.autoSwitchThresholdPercent,
    providerQuotas: settings.providerQuotas || {},
    imageQuotas: settings.imageQuotas || {},
    imageFallbackOrder: settings.imageFallbackOrder || [],
    imageOptions: settings.imageOptions || {},
    imageModels: settings.imageModels || {},
    customImageBaseUrl: settings.customImageBaseUrl || "",
    imageStorageLimit: settings.imageStorageLimit || APP_CONFIG.defaultImageStorageLimit,
    imageMaxBytes: settings.imageMaxBytes || APP_CONFIG.maxImageBytes,
    embedImageMetadata: Boolean(settings.embedImageMetadata),
    snapshotsIncludeImages: Boolean(settings.snapshotsIncludeImages),
  }),
  5: (settings) => ({
    ...settings,
    version: 6,
    lineSpacing: settings.lineSpacing || "default",
    letterSpacing: settings.letterSpacing || "default",
    showTimestamps: settings.showTimestamps !== false,
    hideKeyHint: Boolean(settings.hideKeyHint),
    keyWarning: settings.keyWarning !== false,
    hintsEnabled: settings.hintsEnabled !== false,
    seenHints: settings.seenHints || [],
    notificationSound: Boolean(settings.notificationSound),
    notificationDesktop: Boolean(settings.notificationDesktop),
    notificationVolume: settings.notificationVolume,
    sidebarWidth: settings.sidebarWidth,
    sidebarCollapsed: Boolean(settings.sidebarCollapsed),
    providerNotes: settings.providerNotes || {},
  }),
};

export function normalizeSettings(raw) {
  const defaults = defaultSettings();
  const source = raw && typeof raw === "object" ? raw : {};
  const order = Array.isArray(source.fallbackOrder)
    ? source.fallbackOrder
        .filter((id) => typeof id === "string" && id.length > 0 && id.length <= 64)
        .filter((id, index, list) => list.indexOf(id) === index)
    : [];
  const perModelOptions = {};
  if (source.perModelOptions && typeof source.perModelOptions === "object") {
    for (const [providerId, options] of Object.entries(source.perModelOptions)) {
      if (typeof providerId !== "string" || providerId.length > 64) continue;
      if (!options || typeof options !== "object") continue;
      perModelOptions[providerId] = normalizeOptions(options, defaults.globalOptions);
    }
  }
  const display = normalizeDisplay(source);
  return {
    version: SETTINGS_VERSION,
    theme: ["light", "dark", "contrast", "system"].includes(source.theme)
      ? source.theme
      : defaults.theme,
    autoSwitch: typeof source.autoSwitch === "boolean" ? source.autoSwitch : defaults.autoSwitch,
    cooldownMinutes: Math.round(clampNumber(source.cooldownMinutes, 0, 120, defaults.cooldownMinutes)),
    fallbackOrder: order,
    keyStorageMode: KEY_STORAGE_MODES.includes(source.keyStorageMode)
      ? source.keyStorageMode
      : defaults.keyStorageMode,
    globalOptions: normalizeOptions(source.globalOptions, defaults.globalOptions),
    perModelOptions,
    language:
      source.language === "auto" || LANGUAGE_CODES.includes(source.language)
        ? source.language
        : defaults.language,
    replyLanguage:
      source.replyLanguage === "auto" || LANGUAGE_CODES.includes(source.replyLanguage)
        ? source.replyLanguage
        : defaults.replyLanguage,
    fontSize: FONT_SIZES.includes(display.fontSize) ? display.fontSize : defaults.fontSize,
    chatWidth: CHAT_WIDTHS.includes(display.chatWidth) ? display.chatWidth : defaults.chatWidth,
    compact: typeof source.compact === "boolean" ? source.compact : defaults.compact,
    walkthroughDone:
      typeof source.walkthroughDone === "boolean"
        ? source.walkthroughDone
        : defaults.walkthroughDone,
    autoLockMinutes: normalizeLockMinutes(source.autoLockMinutes),
    tabTitleStatus:
      typeof source.tabTitleStatus === "boolean" ? source.tabTitleStatus : defaults.tabTitleStatus,
    dyslexiaFont:
      typeof source.dyslexiaFont === "boolean" ? source.dyslexiaFont : defaults.dyslexiaFont,
    accent: normalizeAccent(source.accent),
    shortcuts: normalizeShortcutOverrides(source.shortcuts),
    codeWrap: typeof source.codeWrap === "boolean" ? source.codeWrap : defaults.codeWrap,
    codeLineNumbers:
      typeof source.codeLineNumbers === "boolean"
        ? source.codeLineNumbers
        : defaults.codeLineNumbers,
    lineSpacing: LINE_SPACINGS.includes(display.lineSpacing)
      ? display.lineSpacing
      : defaults.lineSpacing,
    letterSpacing: LETTER_SPACINGS.includes(display.letterSpacing)
      ? display.letterSpacing
      : defaults.letterSpacing,
    showTimestamps:
      typeof source.showTimestamps === "boolean" ? source.showTimestamps : defaults.showTimestamps,
    hideKeyHint: typeof source.hideKeyHint === "boolean" ? source.hideKeyHint : defaults.hideKeyHint,
    keyWarning: typeof source.keyWarning === "boolean" ? source.keyWarning : defaults.keyWarning,
    hintsEnabled:
      typeof source.hintsEnabled === "boolean" ? source.hintsEnabled : defaults.hintsEnabled,
    seenHints: normalizeSeenHints(source.seenHints),
    notificationSound:
      typeof source.notificationSound === "boolean"
        ? source.notificationSound
        : defaults.notificationSound,
    notificationDesktop:
      typeof source.notificationDesktop === "boolean"
        ? source.notificationDesktop
        : defaults.notificationDesktop,
    notificationVolume: clampVolume(source.notificationVolume),
    sidebarWidth: clampSidebarWidth(source.sidebarWidth),
    sidebarCollapsed:
      typeof source.sidebarCollapsed === "boolean"
        ? source.sidebarCollapsed
        : defaults.sidebarCollapsed,
    providerNotes: normalizeNotes(source.providerNotes),
    autoSwitchThresholdPercent: clampThreshold(source.autoSwitchThresholdPercent),
    providerQuotas: loadQuotas(source.providerQuotas, "tokens"),
    imageQuotas: loadQuotas(source.imageQuotas, "images"),
    imageFallbackOrder: Array.isArray(source.imageFallbackOrder)
      ? source.imageFallbackOrder
          .filter((id) => typeof id === "string" && id.length > 0 && id.length <= 64)
          .filter((id, index, list) => list.indexOf(id) === index)
      : [],
    imageOptions: normalizeImageOptionsMap(source.imageOptions),
    imageModels: normalizeImageModels(source.imageModels),
    customImageBaseUrl:
      typeof source.customImageBaseUrl === "string"
        ? source.customImageBaseUrl.trim().slice(0, 2048)
        : "",
    imageStorageLimit: Math.round(
      clampNumber(
        source.imageStorageLimit,
        10 * 1024 * 1024,
        5 * 1024 * 1024 * 1024,
        defaults.imageStorageLimit
      )
    ),
    imageMaxBytes: Math.round(
      clampNumber(
        source.imageMaxBytes,
        64 * 1024,
        APP_CONFIG.maxImageBytes,
        defaults.imageMaxBytes
      )
    ),
    embedImageMetadata:
      typeof source.embedImageMetadata === "boolean"
        ? source.embedImageMetadata
        : defaults.embedImageMetadata,
    snapshotsIncludeImages:
      typeof source.snapshotsIncludeImages === "boolean"
        ? source.snapshotsIncludeImages
        : defaults.snapshotsIncludeImages,
    usageRates: normalizeUsageRates(source.usageRates),
    spendAlertUsd: normalizeSpendAlert(source.spendAlertUsd),
  };
}

export function migrateSettings(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaultSettings();
  }
  let working = { ...raw };
  let version = Number(working.version);
  if (!Number.isInteger(version) || version < 1) version = 1;
  working.version = version;
  let guard = 0;
  while (version < SETTINGS_VERSION && guard < 10) {
    const step = SETTINGS_MIGRATIONS[version];
    if (typeof step !== "function") break;
    working = step(working);
    version = Number(working.version) || version + 1;
    guard += 1;
  }
  return normalizeSettings(working);
}

export function loadSettings(area) {
  return migrateSettings(area.get(SETTINGS_KEY, null));
}

export function saveSettings(area, settings) {
  const normalized = normalizeSettings(settings);
  area.set(SETTINGS_KEY, normalized);
  return normalized;
}

export function loadCooldowns(area) {
  const raw = area.get(COOLDOWN_KEY, {});
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  for (const [providerId, until] of Object.entries(raw)) {
    if (typeof providerId === "string" && Number.isFinite(Number(until))) {
      clean[providerId] = Number(until);
    }
  }
  return clean;
}

export function saveCooldowns(area, cooldowns) {
  const now = Date.now();
  const clean = {};
  for (const [providerId, until] of Object.entries(cooldowns || {})) {
    if (typeof providerId === "string" && Number(until) > now) {
      clean[providerId] = Number(until);
    }
  }
  area.set(COOLDOWN_KEY, clean);
  return clean;
}

export function loadKeyMetaList(area) {
  return normalizeKeyMeta(area.get(KEY_META_KEY, {}));
}

export function saveKeyMetaList(area, meta) {
  const clean = normalizeKeyMeta(meta);
  area.set(KEY_META_KEY, clean);
  return clean;
}

export function loadProviderNotes(area) {
  return normalizeNotes(area.get(NOTES_KEY, {}));
}

export function saveProviderNotes(area, notes) {
  const clean = normalizeNotes(notes);
  area.set(NOTES_KEY, clean);
  return clean;
}

export function loadRejected(area) {
  const raw = area.get(REJECTED_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((id) => typeof id === "string" && id.length <= 64);
}

export function saveRejected(area, ids) {
  const clean = Array.from(new Set((ids || []).filter((id) => typeof id === "string")));
  area.set(REJECTED_KEY, clean);
  return clean;
}

/**
 * Provider configuration: model name, context window and optional base URL.
 * Keys are not kept here, they live in the vault.
 */
export function loadProviderConfigs(area) {
  const raw = area.get(PROVIDERS_KEY, {});
  const clean = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return clean;
  for (const [providerId, config] of Object.entries(raw)) {
    if (typeof providerId !== "string" || providerId.length > 64) continue;
    if (!config || typeof config !== "object") continue;
    clean[providerId] = {
      model: cleanText(config.model, 128),
      contextWindow: Math.round(
        clampNumber(config.contextWindow, APP_CONFIG.minContextWindow, APP_CONFIG.maxContextWindow, 0)
      ),
      baseUrl: cleanText(config.baseUrl, APP_CONFIG.maxBaseUrlChars),
    };
  }
  return clean;
}

export function saveProviderConfigs(area, configs) {
  const clean = {};
  for (const [providerId, config] of Object.entries(configs || {})) {
    clean[providerId] = {
      model: cleanText(config.model, 128),
      contextWindow: Math.round(
        clampNumber(config.contextWindow, APP_CONFIG.minContextWindow, APP_CONFIG.maxContextWindow, 0)
      ),
      baseUrl: cleanText(config.baseUrl, APP_CONFIG.maxBaseUrlChars),
    };
  }
  area.set(PROVIDERS_KEY, clean);
  return clean;
}

export function chatTitleFromMessage(text) {
  const flat = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!flat) return "New chat";
  if (flat.length <= 60) return flat;
  const cut = flat.slice(0, 60);
  const lastSpace = cut.lastIndexOf(" ");
  const title = lastSpace > 30 ? cut.slice(0, lastSpace) : cut;
  return `${title}...`;
}

export function createEmptyChat(title, now = Date.now()) {
  return {
    id: createId(),
    title: title || "New chat",
    createdAt: now,
    updatedAt: now,
    pinned: false,
    archived: false,
    messages: [],
  };
}

export function createId() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === "function") {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function normalizeMessage(raw) {
  if (!raw || typeof raw !== "object") {
    throw new ImportError("A message is not an object.");
  }
  if (!CHAT_ROLES.includes(raw.role)) {
    throw new ImportError("A message has an unknown role.");
  }
  if (typeof raw.content !== "string") {
    throw new ImportError("A message has no text.");
  }
  if (raw.content.length > APP_CONFIG.maxMessageChars) {
    throw new ImportError("A message is too long to import.");
  }
  const versions = [];
  if (Array.isArray(raw.versions)) {
    for (const item of raw.versions.slice(0, 20)) {
      if (!item || typeof item !== "object" || typeof item.content !== "string") continue;
      versions.push({
        content: item.content.slice(0, APP_CONFIG.maxMessageChars),
        provider: cleanText(item.provider, 64) || null,
        model: cleanText(item.model, 128) || null,
        createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now(),
      });
    }
  }
  const versionIndex = versions.length
    ? Math.max(0, Math.min(versions.length - 1, Math.round(Number(raw.versionIndex) || 0)))
    : 0;
  return {
    id: cleanText(raw.id, 64) || createId(),
    role: raw.role,
    content: raw.content,
    provider: cleanText(raw.provider, 64) || null,
    model: cleanText(raw.model, 128) || null,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
    partial: Boolean(raw.partial),
    details: normalizeDetails(raw.details),
    versions,
    versionIndex,
    images: normalizeIdList(raw.images),
    imagePrompt: cleanText(raw.imagePrompt, APP_CONFIG.maxImagePromptChars),
    imageOptions:
      raw.imageOptions && typeof raw.imageOptions === "object"
        ? normalizeImageOptions(raw.imageOptions)
        : null,
  };
}

export function normalizeChat(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ImportError("A chat is not an object.");
  }
  if (typeof raw.title !== "string" || !raw.title.trim()) {
    throw new ImportError("A chat has no title.");
  }
  if (raw.title.length > APP_CONFIG.maxTitleChars) {
    throw new ImportError("A chat title is too long.");
  }
  if (!Array.isArray(raw.messages)) {
    throw new ImportError("A chat has no message list.");
  }
  if (raw.messages.length > APP_CONFIG.maxMessagesPerChat) {
    throw new ImportError("A chat has too many messages.");
  }
  const messages = raw.messages.map(normalizeMessage);
  const branches = {};
  if (raw.branches && typeof raw.branches === "object" && !Array.isArray(raw.branches)) {
    let kept = 0;
    for (const [key, list] of Object.entries(raw.branches)) {
      if (kept >= 50 || !Array.isArray(list)) break;
      try {
        branches[cleanText(key, 64)] = list
          .slice(0, APP_CONFIG.maxMessagesPerChat)
          .map(normalizeMessage);
        kept += 1;
      } catch (error) {
        /* skip an unreadable branch */
      }
    }
  }
  return {
    id: cleanText(raw.id, 64) || createId(),
    title: raw.title.trim(),
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
    version: Math.max(1, Math.round(Number(raw.version) || 1)),
    summary: cleanText(raw.summary, 4000) || "",
    pinned: Boolean(raw.pinned),
    archived: Boolean(raw.archived),
    systemPrompt: cleanText(raw.systemPrompt, 4000).trim(),
    preferredModel: cleanText(raw.preferredModel, 128).trim(),
    manualOverride: Boolean(raw.manualOverride),
    branches,
    messages,
  };
}

/* Saved custom APIs. Each entry is an OpenAI compatible https endpoint with
   its own name, model and context window. Keys live in the key vault under
   the entry id, never in this list. */

export const CUSTOM_APIS_KEY = "switchyard.customApis";
export const CUSTOM_API_PREFIX = "custom:";
export const MAX_CUSTOM_APIS = 20;

export function createCustomApiId() {
  return `${CUSTOM_API_PREFIX}${createId()}`;
}

function cleanCustomApi(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = cleanText(raw.name, 60).trim();
  const baseUrl = cleanText(raw.baseUrl, APP_CONFIG.maxBaseUrlChars).trim();
  if (!name || !baseUrl) return null;
  return {
    id: cleanText(raw.id, 64).trim() || createCustomApiId(),
    name,
    baseUrl,
    model: cleanText(raw.model, 128).trim(),
    contextWindow: Math.round(
      clampNumber(raw.contextWindow, APP_CONFIG.minContextWindow, APP_CONFIG.maxContextWindow, 32000)
    ),
  };
}

export function loadCustomApis(area) {
  const raw = area.get(CUSTOM_APIS_KEY, []);
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const list = [];
  for (const item of raw) {
    const clean = cleanCustomApi(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    list.push(clean);
    if (list.length >= MAX_CUSTOM_APIS) break;
  }
  return list;
}

/**
 * The first version of the app had a single built in custom endpoint whose
 * config lived in the provider config table. Turn that into a normal custom
 * API entry once, keeping its id so the stored key still matches.
 */
export function adoptLegacyCustomEndpoint(area, configs) {
  const existing = loadCustomApis(area);
  const legacy = configs && configs.custom;
  if (existing.length || !legacy || !legacy.baseUrl) return existing;
  return saveCustomApis(area, [
    {
      id: "custom",
      name: "Custom endpoint",
      baseUrl: legacy.baseUrl,
      model: legacy.model || "",
      contextWindow: legacy.contextWindow || 32000,
    },
  ]);
}

export function saveCustomApis(area, list) {
  const seen = new Set();
  const clean = [];
  for (const item of Array.isArray(list) ? list : []) {
    const next = cleanCustomApi(item);
    if (!next || seen.has(next.id)) continue;
    seen.add(next.id);
    clean.push(next);
    if (clean.length >= MAX_CUSTOM_APIS) break;
  }
  area.set(CUSTOM_APIS_KEY, clean);
  return clean;
}

function sanitizeStoredChat(raw) {
  try {
    return normalizeChat(raw);
  } catch (error) {
    return null;
  }
}

/**
 * Chat storage. Uses IndexedDB when it is available and a JSON list in
 * localStorage otherwise. Both paths share the same async API.
 */
export function createChatStore({ area, database = null }) {
  const listFromArea = () => {
    const raw = area.get(CHATS_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw.map(sanitizeStoredChat).filter(Boolean);
  };

  const writeArea = (chats) => {
    area.set(CHATS_KEY, chats.slice(0, APP_CONFIG.maxImportedChats));
  };

  return {
    async list() {
      let chats = [];
      if (database) {
        try {
          chats = (await database.getAll()).map(sanitizeStoredChat).filter(Boolean);
        } catch (error) {
          chats = listFromArea();
        }
      } else {
        chats = listFromArea();
      }
      return chats.sort((left, right) => right.updatedAt - left.updatedAt);
    },
    async get(id) {
      if (database) {
        try {
          const stored = await database.get(id);
          return stored ? sanitizeStoredChat(stored) : null;
        } catch (error) {
          return listFromArea().find((chat) => chat.id === id) || null;
        }
      }
      return listFromArea().find((chat) => chat.id === id) || null;
    },
    async save(chat) {
      const clean = normalizeChat(chat);
      if (database) {
        try {
          await database.put(clean);
          return clean;
        } catch (error) {
          const chats = listFromArea().filter((entry) => entry.id !== clean.id);
          chats.push(clean);
          writeArea(chats);
          return clean;
        }
      }
      const chats = listFromArea().filter((entry) => entry.id !== clean.id);
      chats.push(clean);
      writeArea(chats);
      return clean;
    },
    async remove(id) {
      if (database) {
        try {
          await database.delete(id);
        } catch (error) {
          writeArea(listFromArea().filter((entry) => entry.id !== id));
        }
      } else {
        writeArea(listFromArea().filter((entry) => entry.id !== id));
      }
      area.set(ACTIVE_CHAT_KEY, null);
    },
    async clear() {
      if (database) {
        try {
          await database.clear();
        } catch (error) {
          writeArea([]);
        }
      } else {
        writeArea([]);
      }
      area.remove(CHATS_KEY);
    },
    async importMany(chats) {
      let imported = 0;
      for (const chat of chats) {
        if (database) {
          try {
            await database.put(chat);
            imported += 1;
            continue;
          } catch (error) {
            /* fall through to the JSON area */
          }
        }
        const merged = listFromArea().filter((entry) => entry.id !== chat.id);
        merged.push(chat);
        writeArea(merged);
        imported += 1;
      }
      return imported;
    },
  };
}

export function openChatDatabase() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open("switchyard", 2);
    } catch (error) {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("chats")) {
        database.createObjectStore("chats", { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains("images")) {
        const images = database.createObjectStore("images", { keyPath: "id" });
        images.createIndex("byChat", "chatId", { unique: false });
        images.createIndex("byCreated", "createdAt", { unique: false });
      }
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
    request.onsuccess = () => {
      const database = request.result;
      const transact = (mode) => database.transaction("chats", mode).objectStore("chats");
      const imageStore = (mode) => database.transaction("images", mode).objectStore("images");
      const imageCall = (method, value, write = false) =>
        new Promise((done, fail) => {
          const target = imageStore(write ? "readwrite" : "readonly");
          const action = value === undefined ? target[method]() : target[method](value);
          action.onsuccess = () => done(action.result === undefined ? true : action.result);
          action.onerror = () => fail(action.error);
        });
      resolve({
        getAll() {
          return new Promise((done, fail) => {
            const get = transact("readonly").getAll();
            get.onsuccess = () => done(get.result || []);
            get.onerror = () => fail(get.error);
          });
        },
        get(id) {
          return new Promise((done, fail) => {
            const get = transact("readonly").get(id);
            get.onsuccess = () => done(get.result || null);
            get.onerror = () => fail(get.error);
          });
        },
        put(chat) {
          return new Promise((done, fail) => {
            const put = transact("readwrite").put(chat);
            put.onsuccess = () => done(true);
            put.onerror = () => fail(put.error);
          });
        },
        delete(id) {
          return new Promise((done, fail) => {
            const remove = transact("readwrite").delete(id);
            remove.onsuccess = () => done(true);
            remove.onerror = () => fail(remove.error);
          });
        },
        clear() {
          return new Promise((done, fail) => {
            const clear = transact("readwrite").clear();
            clear.onsuccess = () => done(true);
            clear.onerror = () => fail(clear.error);
          }).then(async () => {
            await imageCall("clear", undefined, true).catch(() => null);
            return true;
          });
        },
        getAllImages() {
          return imageCall("getAll").then((list) => list || []);
        },
        getImage(id) {
          return imageCall("get", id).then((entry) => entry || null);
        },
        putImage(entry) {
          return imageCall("put", entry, true).then(() => entry);
        },
        deleteImage(id) {
          return imageCall("delete", id, true);
        },
        clearImages() {
          return imageCall("clear", undefined, true);
        },
      });
    };
  });
}

/**
 * Key vault. Modes: plain localStorage, encrypted with a passphrase, or
 * sessionStorage only. The passphrase itself is only held in memory.
 */
export function createKeyVault({ local, session, mode = "local" }) {
  let currentMode = KEY_STORAGE_MODES.includes(mode) ? mode : "local";
  let memory = {};
  let unlocked = false;
  let passphrase = null;

  const readKeys = (area, key) => {
    const raw = area.get(key, null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const clean = {};
    for (const [providerId, value] of Object.entries(raw)) {
      if (typeof providerId === "string" && typeof value === "string" && value) {
        clean[providerId] = value;
      }
    }
    return clean;
  };

  async function persist(keys) {
    if (currentMode === "local") {
      local.set(KEYS_KEY, keys);
      local.remove(VAULT_KEY);
      session.remove(SESSION_KEYS_KEY);
      return;
    }
    if (currentMode === "session") {
      session.set(SESSION_KEYS_KEY, keys);
      local.remove(KEYS_KEY);
      local.remove(VAULT_KEY);
      return;
    }
    if (!passphrase) {
      throw new VaultError("passphrase_required", "Enter a passphrase to save keys.");
    }
    const blob = await encryptJson(keys, passphrase);
    local.set(VAULT_KEY, blob);
    local.remove(KEYS_KEY);
    session.remove(SESSION_KEYS_KEY);
  }

  const vault = {
    get mode() {
      return currentMode;
    },
    isLocked() {
      return currentMode === "passphrase" && !unlocked;
    },
    async unlock(candidate) {
      if (currentMode !== "passphrase") {
        unlocked = true;
        return {};
      }
      const blob = local.get(VAULT_KEY, null);
      if (!blob) {
        memory = {};
        unlocked = true;
        passphrase = candidate || null;
        return memory;
      }
      const keys = await decryptJson(blob, candidate);
      memory = readKeys({ get: () => keys }, "value");
      unlocked = true;
      passphrase = candidate || null;
      return memory;
    },
    lock() {
      if (currentMode === "passphrase") {
        memory = {};
        unlocked = false;
        passphrase = null;
      }
    },
    async getKeys() {
      if (currentMode === "passphrase") {
        if (!unlocked) {
          throw new VaultError("locked", "Enter your passphrase in Settings to unlock your keys.");
        }
        return { ...memory };
      }
      if (currentMode === "session") {
        memory = readKeys(session, SESSION_KEYS_KEY);
        return { ...memory };
      }
      memory = readKeys(local, KEYS_KEY);
      return { ...memory };
    },
    async getKey(providerId) {
      const keys = await vault.getKeys();
      return keys[providerId] || "";
    },
    async hasKey(providerId) {
      const keys = await vault.getKeys();
      return Boolean(keys[providerId]);
    },
    async setKey(providerId, value) {
      const keys = await vault.getKeys();
      if (value) {
        keys[providerId] = String(value);
      } else {
        delete keys[providerId];
      }
      memory = keys;
      await persist(keys);
      unlocked = currentMode === "passphrase" ? true : unlocked;
      return { ...keys };
    },
    async removeKey(providerId) {
      return vault.setKey(providerId, "");
    },
    async clear() {
      memory = {};
      local.remove(KEYS_KEY);
      local.remove(VAULT_KEY);
      session.remove(SESSION_KEYS_KEY);
      unlocked = currentMode !== "passphrase";
    },
    async setMode(nextMode, nextPassphrase = null) {
      if (!KEY_STORAGE_MODES.includes(nextMode)) {
        throw new VaultError("bad_mode", "That storage mode is not available.");
      }
      const keys = await vault.getKeys();
      currentMode = nextMode;
      if (nextMode === "passphrase") {
        if (!nextPassphrase) {
          throw new VaultError("passphrase_required", "Enter a passphrase to encrypt your keys.");
        }
        passphrase = nextPassphrase;
        unlocked = true;
      } else {
        passphrase = null;
        unlocked = true;
      }
      memory = keys;
      await persist(keys);
      return currentMode;
    },
    async listKeyIds() {
      const keys = await vault.getKeys();
      return Object.keys(keys);
    },
  };

  return vault;
}

function safeSettingsForExport(settings) {
  const normalized = normalizeSettings(settings);
  return {
    version: normalized.version,
    theme: normalized.theme,
    autoSwitch: normalized.autoSwitch,
    cooldownMinutes: normalized.cooldownMinutes,
    fallbackOrder: normalized.fallbackOrder,
    keyStorageMode: normalized.keyStorageMode,
    globalOptions: { ...normalized.globalOptions },
    perModelOptions: { ...normalized.perModelOptions },
    language: normalized.language,
    replyLanguage: normalized.replyLanguage,
    fontSize: normalized.fontSize,
    chatWidth: normalized.chatWidth,
    compact: normalized.compact,
    walkthroughDone: normalized.walkthroughDone,
    autoLockMinutes: normalized.autoLockMinutes,
    tabTitleStatus: normalized.tabTitleStatus,
    dyslexiaFont: normalized.dyslexiaFont,
    accent: normalized.accent,
    shortcuts: { ...normalized.shortcuts },
    codeWrap: normalized.codeWrap,
    codeLineNumbers: normalized.codeLineNumbers,
    lineSpacing: normalized.lineSpacing,
    letterSpacing: normalized.letterSpacing,
    showTimestamps: normalized.showTimestamps,
    hideKeyHint: normalized.hideKeyHint,
    keyWarning: normalized.keyWarning,
    hintsEnabled: normalized.hintsEnabled,
    seenHints: normalized.seenHints.slice(),
    notificationSound: normalized.notificationSound,
    notificationDesktop: normalized.notificationDesktop,
    notificationVolume: normalized.notificationVolume,
    sidebarWidth: normalized.sidebarWidth,
    sidebarCollapsed: normalized.sidebarCollapsed,
    providerNotes: { ...normalized.providerNotes },
    autoSwitchThresholdPercent: normalized.autoSwitchThresholdPercent,
    providerQuotas: JSON.parse(JSON.stringify(normalized.providerQuotas)),
    imageQuotas: JSON.parse(JSON.stringify(normalized.imageQuotas)),
    imageFallbackOrder: normalized.imageFallbackOrder.slice(),
    imageOptions: JSON.parse(JSON.stringify(normalized.imageOptions)),
    imageModels: { ...normalized.imageModels },
    customImageBaseUrl: normalized.customImageBaseUrl,
    imageStorageLimit: normalized.imageStorageLimit,
    imageMaxBytes: normalized.imageMaxBytes,
    embedImageMetadata: normalized.embedImageMetadata,
    snapshotsIncludeImages: normalized.snapshotsIncludeImages,
    usageRates: JSON.parse(JSON.stringify(normalized.usageRates)),
    spendAlertUsd: normalized.spendAlertUsd,
  };
}

export function exportAll({ chats = [], settings, images = null, now = Date.now() } = {}) {
  const payload = {
    app: "switchyard",
    schemaVersion: SETTINGS_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: safeSettingsForExport(settings || defaultSettings()),
    chats: chats.map((chat) => ({
      id: String(chat.id),
      title: String(chat.title),
      createdAt: Number(chat.createdAt),
      updatedAt: Number(chat.updatedAt),
      version: Number(chat.version) || 1,
      summary: typeof chat.summary === "string" ? chat.summary : "",
      systemPrompt: typeof chat.systemPrompt === "string" ? chat.systemPrompt : "",
      preferredModel: typeof chat.preferredModel === "string" ? chat.preferredModel : "",
      messages: chat.messages.map((message) => ({
        id: String(message.id),
        role: message.role,
        content: String(message.content),
        provider: message.provider || null,
        model: message.model || null,
        createdAt: Number(message.createdAt),
        partial: Boolean(message.partial),
        details: message.details || null,
        versions: Array.isArray(message.versions) ? message.versions.slice(0, 20) : [],
        versionIndex: Number(message.versionIndex) || 0,
        images: Array.isArray(message.images) ? message.images.slice(0, 4) : [],
        imagePrompt: typeof message.imagePrompt === "string" ? message.imagePrompt : "",
        imageOptions: message.imageOptions || null,
      })),
    })),
  };
  if (Array.isArray(images)) payload.images = images;
  return JSON.stringify(payload, null, 2);
}

export function exportChatAsMarkdown(chat, now = Date.now()) {
  const lines = [`# ${chat.title}`, ""];
  lines.push(`Exported from Switchyard on ${new Date(now).toISOString().slice(0, 10)}.`);
  lines.push("");
  for (const message of chat.messages) {
    if (message.role === "system-note") {
      lines.push(`> ${message.content}`, "");
      continue;
    }
    const heading =
      message.role === "user"
        ? "You"
        : `${message.provider || "model"} / ${message.model || "unknown"}`;
    lines.push(`## ${heading}`, "", message.content, "");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function parseImport(text, { maxBytes = APP_CONFIG.maxImportBytes } = {}) {
  if (typeof text !== "string" || !text.trim()) {
    throw new ImportError("The file is empty.");
  }
  const size = new TextEncoder().encode(text).length;
  if (size > maxBytes) {
    throw new ImportError("The file is larger than the import limit.");
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ImportError("The file is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ImportError("The file does not contain a Switchyard export.");
  }
  if (!Array.isArray(parsed.chats)) {
    throw new ImportError("The file has no chat list.");
  }
  if (parsed.chats.length > APP_CONFIG.maxImportedChats) {
    throw new ImportError("The file contains too many chats.");
  }
  if (parsed.app !== undefined && parsed.app !== "switchyard") {
    throw new ImportError("The file was not exported by Switchyard.");
  }
  const chats = parsed.chats.map((chat) => normalizeChat(chat));
  let settings = null;
  if (parsed.settings !== undefined) {
    if (!parsed.settings || typeof parsed.settings !== "object" || Array.isArray(parsed.settings)) {
      throw new ImportError("The settings block is not valid.");
    }
    settings = normalizeSettings(parsed.settings);
  }
  const images = [];
  if (parsed.images !== undefined) {
    if (!Array.isArray(parsed.images)) {
      throw new ImportError("The image block is not valid.");
    }
    if (parsed.images.length > 500) {
      throw new ImportError("The file contains too many images.");
    }
    for (const entry of parsed.images) {
      const clean = normalizeImportedImage(entry);
      if (!clean) throw new ImportError("The file contains an image that is not valid.");
      images.push(clean);
    }
  }
  return { chats, settings, images };
}

const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

/** Validate one image from an import. Anything else is refused, not decoded. */
export function normalizeImportedImage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const match = IMAGE_DATA_URL.exec(String(raw.data || ""));
  if (!match) return null;
  const bytes = Math.floor((match[2].length * 3) / 4);
  if (bytes <= 0 || bytes > APP_CONFIG.maxImageBytes) return null;
  return {
    id: cleanText(raw.id, 64) || createId(),
    chatId: cleanText(raw.chatId, 64),
    messageId: cleanText(raw.messageId, 64),
    prompt: cleanText(raw.prompt, APP_CONFIG.maxImagePromptChars),
    revisedPrompt: cleanText(raw.revisedPrompt, 2000),
    provider: cleanText(raw.provider, 64),
    model: cleanText(raw.model, 128),
    width: Math.max(0, Math.round(Number(raw.width) || 0)),
    height: Math.max(0, Math.round(Number(raw.height) || 0)),
    seed: Number.isFinite(Number(raw.seed)) ? Number(raw.seed) : null,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
    mime: match[1],
    dataUrl: match[0],
  };
}

export async function deleteAllData({ local, session, database = null, vault, snapshotStore = null }) {
  if (vault) await vault.clear();
  if (snapshotStore) {
    try {
      await snapshotStore.clear();
    } catch (error) {
      /* snapshots are also removed when the database is deleted */
    }
  }
  try {
    if (typeof caches !== "undefined" && typeof caches.keys === "function") {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith("switchyard-static-")).map((name) => caches.delete(name))
      );
    }
  } catch (error) {
    /* cache storage can be unavailable in private windows */
  }
  const keys = [
    SETTINGS_KEY,
    KEYS_KEY,
    SESSION_KEYS_KEY,
    VAULT_KEY,
    COOLDOWN_KEY,
    REJECTED_KEY,
    CHATS_KEY,
    PROVIDERS_KEY,
    ACTIVE_MODEL_KEY,
    ACTIVE_CHAT_KEY,
    THEME_KEY,
    PALETTE_RECENT_KEY,
    WALKTHROUGH_PROGRESS_KEY,
    CUSTOM_APIS_KEY,
    DRAFTS_KEY,
    TRASH_KEY,
    PRESETS_KEY,
    DIAGNOSTICS_KEY,
    CODE_PREFS_KEY,
    KEY_META_KEY,
    NOTES_KEY,
    "switchyard.composerMode",
    "switchyard.activeImageModel",
  ];
  for (const key of keys) {
    local.remove(key);
    session.remove(key);
  }
  if (database) {
    try {
      await database.clear();
    } catch (error) {
      /* the JSON area was already cleared */
    }
  }
}
