import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  detectLanguage,
  formatDate,
  formatNumber,
  formatRelative,
  getLanguage,
  hasTranslation,
  initLanguage,
  isSupportedLanguage,
  resolveLanguage,
  setDevelopment,
  setLanguage,
  t,
} from "../js/i18n.js";
import { SETTINGS_KEY, createJsonArea, memoryStorage } from "../js/storage.js";

const LOCALES = new URL("../locales/", import.meta.url);

function loadLocale(code) {
  return JSON.parse(readFileSync(new URL(`${code}.json`, LOCALES), "utf8"));
}

function placeholders(value) {
  if (value && typeof value === "object") {
    const found = new Set();
    for (const child of Object.values(value)) {
      for (const name of placeholders(child)) found.add(name);
    }
    return found;
  }
  return new Set([...String(value).matchAll(/\{(\w+)\}/g)].map((match) => match[1]));
}

function strings(value) {
  if (value && typeof value === "object") return Object.values(value);
  return [value];
}

test("every listed language has a file and every file is listed", () => {
  const codes = LANGUAGES.map((language) => language.code);
  assert.equal(new Set(codes).size, codes.length);
  assert.deepEqual(codes, ["en", "hi", "es", "fr", "de", "pt"]);
  const files = readdirSync(LOCALES)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.replace(/\.json$/, ""))
    .sort();
  assert.deepEqual(files, codes.slice().sort());
  for (const language of LANGUAGES) {
    assert.equal(typeof language.nativeName, "string");
    assert.ok(language.nativeName.length > 0);
    assert.ok(["ltr", "rtl"].includes(language.dir));
  }
  assert.equal(isSupportedLanguage("de"), true);
  assert.equal(isSupportedLanguage("de-AT"), false);
});

test("every locale has the English keys, placeholders and no empty strings", () => {
  const base = loadLocale(DEFAULT_LANGUAGE);
  for (const language of LANGUAGES) {
    const table = loadLocale(language.code);
    const missing = Object.keys(base).filter((key) => !(key in table));
    const extra = Object.keys(table).filter((key) => !(key in base));
    assert.deepEqual(missing, [], `${language.code} is missing keys`);
    assert.deepEqual(extra, [], `${language.code} has extra keys`);
    for (const [key, value] of Object.entries(table)) {
      const expected = [...placeholders(base[key])].sort();
      const actual = [...placeholders(value)].sort();
      assert.deepEqual(actual, expected, `${language.code} ${key} placeholders`);
      for (const text of strings(value)) {
        assert.equal(typeof text, "string", `${language.code} ${key} is not a string`);
        assert.ok(text.trim().length > 0, `${language.code} ${key} is empty`);
      }
    }
  }
});

test("browser languages are detected with a fall back to English", () => {
  assert.equal(detectLanguage({ languages: ["fr-CA", "en-US"] }), "fr");
  assert.equal(detectLanguage({ languages: ["ja", "de-DE"] }), "de");
  assert.equal(detectLanguage({ languages: ["ja", "ko"] }), "en");
  assert.equal(detectLanguage({ language: "pt-BR" }), "pt");
  assert.equal(detectLanguage(null), "en");
  assert.equal(detectLanguage({}), "en");
  assert.equal(resolveLanguage("auto", { languages: ["es-MX"] }), "es");
  assert.equal(resolveLanguage("de", { languages: ["es-MX"] }), "de");
  assert.equal(resolveLanguage("klingon", { languages: ["hi"] }), "hi");
  assert.equal(resolveLanguage("", { languages: [] }), "en");
});

test("setLanguage updates the document language and direction", () => {
  const attributes = {};
  const fakeDocument = {
    documentElement: {
      setAttribute: (name, value) => {
        attributes[name] = value;
      },
    },
    querySelectorAll: () => [],
  };
  const previous = globalThis.document;
  globalThis.document = fakeDocument;
  try {
    const resolved = setLanguage("fr", { persist: false, navigatorRef: { languages: ["en"] } });
    assert.equal(resolved, "fr");
    assert.equal(attributes.lang, "fr");
    assert.equal(attributes.dir, "ltr");
    assert.equal(getLanguage(), "fr");

    setLanguage("auto", { persist: false, navigatorRef: { languages: ["pt-BR"] } });
    assert.equal(attributes.lang, "pt");
    assert.equal(attributes.dir, "ltr");
  } finally {
    globalThis.document = previous;
    setLanguage("en", { persist: false });
  }
});

test("initLanguage reads the saved choice and remembers it", () => {
  const area = createJsonArea(memoryStorage());
  area.set(SETTINGS_KEY, { language: "de", theme: "dark" });
  const resolved = initLanguage({ area, navigatorRef: { languages: ["en"] } });
  assert.equal(resolved, "de");

  area.set(SETTINGS_KEY, { language: "auto" });
  assert.equal(initLanguage({ area, navigatorRef: { languages: ["hi-IN"] } }), "hi");

  area.set(SETTINGS_KEY, { language: "de", theme: "dark" });
  setLanguage("es", { area, navigatorRef: { languages: ["en"] } });
  assert.equal(area.get(SETTINGS_KEY).language, "es");
  assert.equal(area.get(SETTINGS_KEY).theme, "dark", "other settings are kept");

  setLanguage("en", { persist: false });
});

test("a missing entry falls back to English and warns only in development", () => {
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    setDevelopment(true);
    assert.equal(t("not.a.real.key", {}, { code: "fr" }), "not.a.real.key");
    assert.ok(
      warnings.some((line) => line.includes("[i18n] unknown entry:")),
      "development warns about the missing translation"
    );

    warnings.length = 0;
    setDevelopment(false);
    assert.equal(t("not.a.real.key", {}, { code: "fr" }), "not.a.real.key");
    assert.deepEqual(warnings, [], "production stays quiet");
  } finally {
    console.warn = original;
    setDevelopment(false);
  }
  assert.equal(hasTranslation("chats.count"), true);
  assert.equal(hasTranslation("not.a.real.key"), false);
});

test("plural entries follow Intl rules, including zero as singular", () => {
  setLanguage("en", { persist: false });
  assert.equal(t("chats.count", { count: 0 }), "0 chats");
  assert.equal(t("chats.count", { count: 1 }), "1 chat");
  assert.equal(t("chats.count", { count: 5 }), "5 chats");

  for (const code of ["fr", "hi", "pt"]) {
    const forms = loadLocale(code)["chats.count"];
    const zero = t("chats.count", { count: 0 }, { code });
    const one = t("chats.count", { count: 1 }, { code });
    const many = t("chats.count", { count: 5 }, { code });
    assert.equal(zero, forms.one.replace("{count}", "0"), `${code} zero is singular`);
    assert.equal(one, forms.one.replace("{count}", "1"), `${code} one is singular`);
    assert.equal(many, forms.other.replace("{count}", "5"), `${code} five is plural`);
    assert.notEqual(zero, many, `${code} zero and five differ`);
  }
  const spanish = loadLocale("es")["chats.count"];
  assert.equal(t("chats.count", { count: 0 }, { code: "es" }), spanish.other.replace("{count}", "0"));
  assert.equal(t("chats.count", { count: 1 }, { code: "es" }), spanish.one);
});

test("placeholders are filled and numbers and dates follow the language", () => {
  setLanguage("en", { persist: false });
  assert.equal(t("walkthrough.progress", { step: 2, total: 6 }), "Step 2 of 6");
  assert.equal(
    t("walkthrough.step3.open", { provider: "Groq" }),
    "Open the Groq key page"
  );
  assert.equal(t("walkthrough.progress", { step: 2 }), "Step 2 of {total}");

  setLanguage("de", { persist: false, navigatorRef: { languages: ["en"] } });
  try {
    assert.match(t("walkthrough.progress", { step: 2, total: 6 }), /2.*6/);
    assert.equal(formatNumber(1234.5, { maximumFractionDigits: 1 }), "1.234,5");
    assert.match(formatDate(Date.UTC(2024, 0, 15), { dateStyle: "medium" }), /2024/);
  } finally {
    setLanguage("en", { persist: false });
  }

  assert.equal(formatNumber(1234.5, { maximumFractionDigits: 1 }), "1,234.5");
  assert.match(formatDate(Date.UTC(2024, 0, 15)), /2024/);
  assert.equal(formatDate("not a date"), "");
  assert.match(formatRelative(Date.now() - 3 * 86400000), /3 days ago/);
  assert.equal(formatRelative(0), "");
});

test("interface language never changes the chat reply language", () => {
  const area = createJsonArea(memoryStorage());
  area.set(SETTINGS_KEY, { language: "en", replyLanguage: "hi", theme: "dark" });
  setLanguage("fr", { area, navigatorRef: { languages: ["en"] } });
  const stored = area.get(SETTINGS_KEY);
  assert.equal(stored.language, "fr", "interface language changes");
  assert.equal(stored.replyLanguage, "hi", "reply language is untouched");
  assert.equal(stored.theme, "dark", "other settings are kept");
  setLanguage("en", { persist: false });
});

test("reply language defaults to following the user's message", async () => {
  const i18n = await import("../js/i18n.js");
  const { normalizeSettings } = await import("../js/storage.js");
  assert.equal(i18n.getReplyLanguage({}), "auto");
  assert.equal(i18n.getReplyLanguage({ replyLanguage: "xx" }), "auto");
  assert.equal(i18n.replyLanguageInstruction({ replyLanguage: "auto" }), null);
  assert.equal(i18n.replyLanguageInstruction({}), null);
  assert.equal(i18n.applyReplyLanguage("Be concise.", {}), "Be concise.");
  assert.equal(i18n.applyReplyLanguage("", { replyLanguage: "de" }), "Please reply in Deutsch.");
  assert.match(
    i18n.applyReplyLanguage("Be concise.", { replyLanguage: "hi" }),
    /Be concise\./
  );
  assert.match(
    i18n.applyReplyLanguage("Be concise.", { replyLanguage: "hi" }),
    /हिन्दी/
  );
  assert.equal(normalizeSettings({}).replyLanguage, "auto");
  assert.equal(normalizeSettings({ replyLanguage: "es" }).replyLanguage, "es");
  assert.equal(normalizeSettings({ replyLanguage: "bogus" }).replyLanguage, "auto");
});
