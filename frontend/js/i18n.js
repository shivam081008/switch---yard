/**
 * Interface translations without a framework.
 *
 * Every language is a JSON file under frontend/locales/ and one entry in
 * LANGUAGES. English is the source of truth: a missing entry falls back to it
 * and warns only when the page is served from a development address.
 *
 * Placeholders use braces, for example "Step {step} of {total}". Plural
 * entries are objects keyed by Intl.PluralRules categories, for example
 * {"one": "1 chat", "other": "{count} chats"}. Numbers, dates and relative
 * times go through Intl in the active language.
 */

export const DEFAULT_LANGUAGE = "en";
export const SETTINGS_KEY = "switchyard.settings";
export const LANGUAGE_CHOICE_AUTO = "auto";

/* Adding a language: drop a JSON file in frontend/locales/ and add one line
   here. The code is the base language tag and must match the file name. */
export const LANGUAGES = Object.freeze([
  {
    code: "en",
    name: "English",
    nativeName: "English",
    dir: "ltr",
    load: () => import("../locales/en.json", { with: { type: "json" } }),
  },
  {
    code: "hi",
    name: "Hindi",
    nativeName: "हिन्दी",
    dir: "ltr",
    load: () => import("../locales/hi.json", { with: { type: "json" } }),
  },
  {
    code: "es",
    name: "Spanish",
    nativeName: "Español",
    dir: "ltr",
    load: () => import("../locales/es.json", { with: { type: "json" } }),
  },
  {
    code: "fr",
    name: "French",
    nativeName: "Français",
    dir: "ltr",
    load: () => import("../locales/fr.json", { with: { type: "json" } }),
  },
  {
    code: "de",
    name: "German",
    nativeName: "Deutsch",
    dir: "ltr",
    load: () => import("../locales/de.json", { with: { type: "json" } }),
  },
  {
    code: "pt",
    name: "Portuguese",
    nativeName: "Português",
    dir: "ltr",
    load: () => import("../locales/pt.json", { with: { type: "json" } }),
  },
]);

export const LANGUAGE_CODES = Object.freeze(LANGUAGES.map((language) => language.code));

const MESSAGES = new Map();
for (const language of LANGUAGES) {
  const module = await language.load();
  const table = module && module.default ? module.default : module;
  MESSAGES.set(language.code, Object.freeze({ ...table }));
}

const listeners = new Set();
let currentCode = DEFAULT_LANGUAGE;
let currentChoice = LANGUAGE_CHOICE_AUTO;
let development = defaultDevelopment();

function defaultDevelopment() {
  try {
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch (error) {
    return false;
  }
}

/** Turn development warnings on or off. Tests use this; the default is the host. */
export function setDevelopment(value) {
  development = Boolean(value);
}

export function isDevelopment() {
  return development;
}

export function getLanguages() {
  return LANGUAGES.slice();
}

export function isSupportedLanguage(code) {
  return LANGUAGE_CODES.includes(String(code || ""));
}

export function getDirection(code = currentCode) {
  const language = LANGUAGES.find((entry) => entry.code === code);
  return language ? language.dir : "ltr";
}

export function getLanguage() {
  return currentCode;
}

/**
 * Reply language is a SEPARATE setting from the interface language.
 *
 * - "auto" (default): the model replies in the language of the user's own
 *   message. The interface language is never sent to a provider and never
 *   added to a system prompt, so switching the website language cannot
 *   change the language of a chat.
 * - a language code: only an explicit user choice adds one short reply
 *   instruction, and only to the outgoing system prompt for that turn.
 *   Stored chat messages are never rewritten or translated.
 */
export function normalizeReplyLanguage(value) {
  return value === LANGUAGE_CHOICE_AUTO || LANGUAGE_CODES.includes(String(value || ""))
    ? String(value || LANGUAGE_CHOICE_AUTO)
    : LANGUAGE_CHOICE_AUTO;
}

export function getReplyLanguage(settings) {
  if (!settings || typeof settings !== "object") return LANGUAGE_CHOICE_AUTO;
  return normalizeReplyLanguage(settings.replyLanguage);
}

/** One instruction, or null. Null means: send the system prompt untouched. */
export function replyLanguageInstruction(settings) {
  const code = getReplyLanguage(settings);
  if (code === LANGUAGE_CHOICE_AUTO) return null;
  const language = LANGUAGES.find((entry) => entry.code === code);
  const name = language ? language.nativeName : code;
  return `Please reply in ${name}.`;
}

/** Combine a system prompt with the reply-language instruction, if any. */
export function applyReplyLanguage(systemPrompt, settings) {
  const instruction = replyLanguageInstruction(settings);
  if (!instruction) return systemPrompt || null;
  if (systemPrompt && String(systemPrompt).trim()) return `${systemPrompt}\n\n${instruction}`;
  return instruction;
}

export function getLanguageChoice() {
  return currentChoice;
}

/** First supported match from the browser's language list, else English. */
export function detectLanguage(navigatorRef = typeof navigator === "undefined" ? null : navigator) {
  if (!navigatorRef) return DEFAULT_LANGUAGE;
  const candidates = [];
  if (Array.isArray(navigatorRef.languages)) candidates.push(...navigatorRef.languages);
  if (typeof navigatorRef.language === "string") candidates.push(navigatorRef.language);
  for (const tag of candidates) {
    const base = String(tag || "").toLowerCase().split("-")[0];
    if (LANGUAGE_CODES.includes(base)) return base;
  }
  return DEFAULT_LANGUAGE;
}

/** Resolve a stored choice ("auto" or a language code) to a language code. */
export function resolveLanguage(choice, navigatorRef) {
  if (choice && choice !== LANGUAGE_CHOICE_AUTO && isSupportedLanguage(choice)) return choice;
  return detectLanguage(navigatorRef);
}

export function translationsFor(code) {
  return MESSAGES.get(code) || {};
}

export function lookup(code, name) {
  const table = MESSAGES.get(code);
  if (!table) return undefined;
  if (Object.prototype.hasOwnProperty.call(table, name)) return table[name];
  return undefined;
}

export function hasTranslation(name, code = DEFAULT_LANGUAGE) {
  return lookup(code, name) !== undefined;
}

export function formatNumber(value, options = {}) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  try {
    return new Intl.NumberFormat(currentCode, options).format(numeric);
  } catch (error) {
    return String(numeric);
  }
}

export function formatDate(value, options = { dateStyle: "medium" }) {
  const date = value instanceof Date ? value : new Date(Number(value));
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(currentCode, options).format(date);
  } catch (error) {
    return date.toISOString();
  }
}

export function formatTime(value) {
  return formatDate(value, { timeStyle: "short" });
}

export function formatRelative(value, now = Date.now()) {
  const stamp = Number(value);
  if (!Number.isFinite(stamp) || stamp <= 0) return "";
  const diffSeconds = Math.round((stamp - now) / 1000);
  const units = [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  try {
    const formatter = new Intl.RelativeTimeFormat(currentCode, { numeric: "auto" });
    for (const [unit, seconds] of units) {
      if (Math.abs(diffSeconds) >= seconds) {
        return formatter.format(Math.round(diffSeconds / seconds), unit);
      }
    }
    return formatter.format(diffSeconds, "second");
  } catch (error) {
    return "";
  }
}

function interpolate(template, params = {}) {
  return String(template).replace(/\{(\w+)\}/g, (match, name) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return match;
    const value = params[name];
    if (typeof value === "number") return formatNumber(value);
    return String(value);
  });
}

function pluralEntry(entry, code, count) {
  if (!entry || typeof entry !== "object") return entry;
  let rule = "other";
  try {
    rule = new Intl.PluralRules(code).select(Number(count));
  } catch (error) {
    rule = "other";
  }
  return entry[rule] !== undefined ? entry[rule] : entry.other;
}

/**
 * Translate one entry. Missing names fall back to English, then to the name
 * itself so the interface keeps working with an incomplete locale file.
 */
export function t(name, params = {}, { code = currentCode } = {}) {
  let entry = lookup(code, name);
  let usedCode = code;
  if (entry === undefined && code !== DEFAULT_LANGUAGE) {
    entry = lookup(DEFAULT_LANGUAGE, name);
    usedCode = DEFAULT_LANGUAGE;
    if (entry !== undefined && development) {
      console.warn("[i18n] missing entry:", name, "in", code);
    }
  }
  if (entry === undefined) {
    if (development) console.warn("[i18n] unknown entry:", name);
    return String(name);
  }
  if (typeof entry === "object") {
    const chosen = pluralEntry(entry, usedCode, params.count);
    if (chosen === undefined) return String(name);
    return interpolate(chosen, params);
  }
  return interpolate(entry, params);
}

/** Translate a plural entry by count, for example "1 chat" or "4 chats". */
export function plural(name, count, params = {}) {
  return t(name, { ...params, count }, { code: currentCode });
}

/**
 * Replace every marked node in the document: data-i18n for text,
 * data-i18n-aria-label, data-i18n-title, data-i18n-placeholder and
 * data-i18n-alt for attributes.
 */
export function translateDocument(root = typeof document === "undefined" ? null : document) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  /* Never translate inside preserved chat content: message bodies are the
     user's and the model's own words, in their own language. Only chrome
     (labels, buttons, dates) is translated, and only via fresh nodes. */
  for (const node of root.querySelectorAll("[data-i18n]")) {
    if (node.closest && node.closest("[data-preserve-content]")) continue;
    const name = node.getAttribute("data-i18n");
    if (name) node.textContent = t(name);
  }
  const attributes = ["aria-label", "title", "placeholder", "alt"];
  for (const attribute of attributes) {
    for (const node of root.querySelectorAll(`[data-i18n-${attribute}]`)) {
      const name = node.getAttribute(`data-i18n-${attribute}`);
      if (name) node.setAttribute(attribute, t(name));
    }
  }
}

function applyDocumentLanguage(code) {
  if (typeof document === "undefined" || !document.documentElement) return;
  document.documentElement.setAttribute("lang", code);
  document.documentElement.setAttribute("dir", getDirection(code));
}

/** Switch the INTERFACE language now. This changes website chrome only:
 * it never writes settings.replyLanguage, never touches stored chats and
 * never changes what language a model replies in. Pass persist:false to
 * stop at memory. */
export function setLanguage(code, { area = null, navigatorRef = undefined, persist = true } = {}) {
  const choice = code === LANGUAGE_CHOICE_AUTO || code === "" || code === null ? LANGUAGE_CHOICE_AUTO : String(code);
  const resolved = resolveLanguage(choice, navigatorRef);
  currentChoice = choice;
  currentCode = resolved;
  applyDocumentLanguage(resolved);
  if (persist && area) {
    const stored = area.get(SETTINGS_KEY, null);
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      area.set(SETTINGS_KEY, { ...stored, language: choice });
    }
  }
  translateDocument();
  listeners.forEach((listener) => listener(resolved, choice));
  return resolved;
}

/** Read the saved choice and apply it. Called once per page on start up. */
export function initLanguage({ area = null, navigatorRef = undefined } = {}) {
  let choice = LANGUAGE_CHOICE_AUTO;
  if (area) {
    const stored = area.get(SETTINGS_KEY, null);
    if (stored && typeof stored === "object" && typeof stored.language === "string") {
      choice = stored.language;
    }
  }
  currentChoice = choice;
  currentCode = resolveLanguage(choice, navigatorRef);
  applyDocumentLanguage(currentCode);
  translateDocument();
  return currentCode;
}

export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
