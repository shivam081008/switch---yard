import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { createDraftStore, debounce, NEW_CHAT_DRAFT, DRAFT_DEBOUNCE_MS } from "../js/drafts.js";
import { createTrashStore, daysUntilPurge, purgeExpired, TRASH_KEY, UNDO_WINDOW_MS } from "../js/trash.js";
import { createAutoLock, LOCK_TIMEOUTS, normalizeLockMinutes } from "../js/autolock.js";
import { bannerFor, connectionState, sendBlockedReason } from "../js/connection.js";
import { buildDiagnostics, looksSafe, MAX_ERRORS, recordError, stripUrl } from "../js/diagnostics.js";
import {
  SETTINGS_KEY,
  SETTINGS_VERSION,
  createJsonArea,
  deleteAllData,
  loadSettings,
  memoryStorage,
  saveSettings,
} from "../js/storage.js";
import { APP_VERSION } from "../js/version.js";
import { RELEASES } from "../js/releases.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOCALES = path.join(HERE, "..", "locales");

function area() {
  return createJsonArea(memoryStorage());
}

test("drafts save, restore, clear and move to the new chat id", () => {
  const store = createDraftStore(area());
  assert.equal(store.get("chat-1"), "");
  store.set("chat-1", "half written");
  assert.equal(store.get("chat-1"), "half written");
  store.move(NEW_CHAT_DRAFT, "chat-2");
  assert.equal(store.get(NEW_CHAT_DRAFT), "");
  store.set("chat-1", "   ");
  assert.equal(store.get("chat-1"), "");
  store.set("chat-1", "x");
  store.clear("chat-1");
  assert.equal(store.get("chat-1"), "");
});

test("draft debounce waits about half a second and can flush", async () => {
  assert.equal(DRAFT_DEBOUNCE_MS, 500);
  const seen = [];
  const save = debounce((value) => seen.push(value), 10);
  save("a");
  save("ab");
  assert.deepEqual(seen, []);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(seen, ["ab"]);
  save("abc");
  save.flush();
  assert.deepEqual(seen, ["ab", "abc"]);
  save("ignored");
  save.cancel();
  assert.deepEqual(seen, ["ab", "abc"]);
});

test("trash keeps an entry for thirty days and purges older ones", () => {
  const store = area();
  const trash = createTrashStore(store, { now: () => 1_000 });
  const entry = trash.add({ kind: "chat", id: "c1", title: "One", payload: { id: "c1" } });
  assert.equal(trash.count(), 1);
  assert.equal(trash.get(entry.trashId).title, "One");
  assert.equal(daysUntilPurge(1_000, 1_000), 30);
  const old = 1_000 + 31 * 24 * 60 * 60 * 1000;
  assert.deepEqual(purgeExpired(store, old), ["c1"]);
  assert.equal(trash.count(), 0);
  assert.ok(UNDO_WINDOW_MS >= 10000);
});

test("trash restores and drops entries", () => {
  const store = area();
  const trash = createTrashStore(store);
  const first = trash.add({ kind: "chat", id: "c1", payload: {} });
  const second = trash.add({ kind: "message", id: "m1", payload: {} });
  assert.equal(trash.drop(first.trashId), 1);
  assert.equal(trash.list()[0].trashId, second.trashId);
  trash.clear();
  assert.equal(trash.count(), 0);
  assert.deepEqual(store.get(TRASH_KEY, []), []);
});

test("settings migration moves version 4 to the current schema with new defaults", () => {
  assert.equal(SETTINGS_VERSION, 7);
  const store = area();
  store.set(SETTINGS_KEY, { version: 4, theme: "dark", autoSwitch: false });
  const settings = loadSettings(store);
  assert.equal(settings.version, 7);
  assert.equal(settings.theme, "dark");
  assert.equal(settings.autoSwitch, false);
  assert.equal(settings.autoLockMinutes, 15);
  assert.equal(settings.tabTitleStatus, true);
  assert.equal(settings.accent, "green");
  assert.deepEqual(settings.shortcuts, {});
});

test("contrast theme and new settings survive a save round trip", () => {
  const store = area();
  const saved = saveSettings(store, {
    theme: "contrast",
    autoLockMinutes: 30,
    dyslexiaFont: true,
    accent: "orange",
    shortcuts: { "chat.new": "Ctrl+Shift+J" },
    codeWrap: true,
    codeLineNumbers: true,
  });
  assert.equal(saved.theme, "contrast");
  assert.equal(saved.autoLockMinutes, 30);
  assert.equal(saved.dyslexiaFont, true);
  assert.equal(saved.accent, "orange");
  assert.equal(saved.shortcuts["chat.new"], "Ctrl+Shift+J");
  assert.equal(saved.codeWrap, true);
  assert.equal(saved.codeLineNumbers, true);
  assert.equal(loadSettings(store).theme, "contrast");
});

test("auto lock ignores off mode and honours the allowed values", () => {
  assert.deepEqual([...LOCK_TIMEOUTS], [0, 5, 15, 30, 60]);
  assert.equal(normalizeLockMinutes(12), 15);
  assert.equal(normalizeLockMinutes("30"), 30);
  assert.equal(normalizeLockMinutes(0), 0);
  let locked = 0;
  const lock = createAutoLock({
    timeoutMinutes: 0,
    enabled: true,
    onLock: () => (locked += 1),
    schedule: () => 1,
    cancel: () => {},
  });
  assert.equal(lock.lockNow(), false);
  assert.equal(locked, 0);
});

test("auto lock waits for a streaming reply to finish", () => {
  let callback = null;
  let streaming = true;
  let locked = 0;
  const lock = createAutoLock({
    timeoutMinutes: 5,
    enabled: true,
    isStreaming: () => streaming,
    onLock: () => (locked += 1),
    schedule: (fn) => {
      callback = fn;
      return 1;
    },
    cancel: () => {
      callback = null;
    },
  });
  streaming = false;
  lock.activity();
  streaming = true;
  callback();
  assert.equal(locked, 0);
  streaming = false;
  lock.streamFinished();
  assert.equal(locked, 1);
  assert.equal(lock.isLocked(), true);
  lock.unlock();
  assert.equal(lock.isLocked(), false);
});

test("connection banners cover offline, back online and dismissal", () => {
  const t = (key) => key;
  const offline = connectionState(null, false);
  assert.equal(bannerFor(offline, t).kind, "offline");
  assert.equal(sendBlockedReason({ online: false, hasText: true, hasModel: true, streaming: false }), "offline");
  const back = connectionState(offline, true);
  assert.equal(bannerFor(back, t).kind, "online");
  assert.equal(bannerFor({ ...back, dismissed: true }, t), null);
  assert.equal(sendBlockedReason({ online: true, hasText: false, hasModel: true, streaming: false }), "empty");
  assert.equal(sendBlockedReason({ online: true, hasText: true, hasModel: true, streaming: true }), "streaming");
});

test("diagnostics contain no keys, message text or query strings", () => {
  const report = buildDiagnostics({
    version: APP_VERSION,
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36",
    language: "de",
    theme: "contrast",
    features: ["passphrase", "pwa"],
    providers: ["OpenAI", "Groq"],
    errors: [{ category: "network", at: 1_700_000_000_000, detail: "https://example.com/path?key=secret" }],
    now: 1_700_000_100_000,
  });
  assert.match(report, /Chrome/);
  assert.match(report, /Windows/);
  assert.match(report, /OpenAI, Groq/);
  assert.match(report, /network/);
  assert.doesNotMatch(report, /\?key=/);
  assert.equal(looksSafe(report), true);
  assert.equal(looksSafe("sk-abcdefghijkl"), false);
  assert.equal(stripUrl("https://x.test/a?b=1"), "https://x.test/a");
  assert.equal(MAX_ERRORS, 20);
});

test("error log keeps only the last twenty categories", () => {
  const store = area();
  for (let index = 0; index < 30; index += 1) recordError(store, "network", 1000 + index);
  const stored = store.get("switchyard.errorLog", []);
  assert.equal(stored.length, 20);
  assert.equal(stored[0].at, 1029);
});

test("delete all data clears drafts, trash, presets, diagnostics and code preferences", async () => {
  const local = memoryStorage();
  const session = memoryStorage();
  const store = createJsonArea(local);
  store.set("switchyard.drafts", { a: "x" });
  store.set("switchyard.trash", [{ id: "x" }]);
  store.set("switchyard.presets", [{ id: "p" }]);
  store.set("switchyard.errorLog", [{ category: "network" }]);
  store.set("switchyard.codePrefs", { wrap: true });
  await deleteAllData({ local: store, session: createJsonArea(session), database: null });
  for (const key of [
    "switchyard.drafts",
    "switchyard.trash",
    "switchyard.presets",
    "switchyard.errorLog",
    "switchyard.codePrefs",
  ]) {
    assert.equal(local.getItem(key), null, key);
  }
});

test("the version has one source and the changelog starts with it", () => {
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(RELEASES[0].version, APP_VERSION);
  assert.ok(RELEASES.every((release) => /^\d{4}-\d{2}-\d{2}$/.test(release.date)));
  const source = readFileSync(path.join(HERE, "..", "js", "version.js"), "utf8");
  assert.match(source, new RegExp(`APP_VERSION = "${APP_VERSION.replace(/\./g, "\\.")}"`));
});

test("every locale has the same keys and placeholders", () => {
  const files = readdirSync(LOCALES).filter((name) => name.endsWith(".json"));
  assert.equal(files.length, 6);
  const base = JSON.parse(readFileSync(path.join(LOCALES, "en.json"), "utf8"));
  const placeholders = (value) =>
    typeof value === "string" ? [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(",") : "";
  for (const file of files) {
    const data = JSON.parse(readFileSync(path.join(LOCALES, file), "utf8"));
    assert.deepEqual(Object.keys(data).sort(), Object.keys(base).sort(), file);
    for (const [key, value] of Object.entries(base)) {
      assert.equal(placeholders(data[key]), placeholders(value), `${file} ${key}`);
    }
  }
});
