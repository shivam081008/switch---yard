import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  last4Of,
  maskKey,
  markKeyChecked,
  markKeyUsed,
  normalizeKeyMeta,
  planRecheck,
  recheckProgress,
} from "../js/keymeta.js";
import { helpForError, PROVIDER_HELP, validateHelpData } from "../js/provider-help.js";
import { cleanNote, MAX_NOTE_LENGTH, normalizeNotes, setNote } from "../js/provider-notes.js";
import {
  bumpChatVersion,
  chatVersion,
  conflictedCopy,
  resolveChatConflict,
  withChatLock,
} from "../js/multitab.js";
import { buildUsageReport, chatsBefore, cleanupPreview, formatBytes } from "../js/storage-usage.js";
import {
  damagedExport,
  latestValidSnapshot,
  rotateSnapshots,
  shouldSnapshot,
  takeSnapshot,
  validateSnapshot,
} from "../js/snapshots.js";
import {
  buildSettingsExport,
  parseSettingsImport,
  mergeImportedSettings,
  settingsDiff,
  SETTINGS_EXPORT_KIND,
} from "../js/settings-transfer.js";
import { notificationAction, shouldAlert, statusTitleKey } from "../js/notifications.js";
import { faviconFor, nextStateAfterReply, shouldSwapFavicon } from "../js/favicon.js";
import { markHintSeen, resetHints, shouldShowHint } from "../js/hints.js";
import { applyDisplay, normalizeDisplay, LINE_SPACING_VALUES } from "../js/display.js";
import { migrateSettings, normalizeSettings, loadSettings, saveSettings, memoryStorage, createJsonArea, defaultSettings } from "../js/storage.js";

test("only the last four characters are kept as key metadata", () => {
  assert.equal(last4Of("sk-abcdefgh1234"), "1234");
  assert.equal(last4Of("short"), "");
  assert.equal(maskKey("sk-abcdefgh1234"), "**** 1234");
  assert.equal(maskKey("", { last4: "1234", hide: true }), "stored");
  const meta = markKeyUsed({}, "openai", 1000);
  assert.equal(meta.openai.lastUsedAt, 1000);
  const checked = markKeyChecked(meta, "openai", "valid", 2000);
  assert.equal(checked.openai.lastCheck, "valid");
  assert.equal(checked.openai.lastUsedAt, 1000);
  assert.equal(JSON.stringify(checked).includes("sk-"), false);
  assert.deepEqual(normalizeKeyMeta({ x: { last4: "123456" } }).x.last4, "3456");
});

test("recheck runs one key at a time with a pause between calls", () => {
  const plan = planRecheck(["a", "b", "c"], { delayMs: 900 });
  assert.deepEqual(plan.map((step) => step.delayMs), [0, 900, 900]);
  assert.deepEqual(recheckProgress(2, 3), { done: 2, total: 3, complete: false });
  assert.equal(recheckProgress(3, 3).complete, true);
  assert.deepEqual(planRecheck(["a", ""]), [{ providerId: "a", delayMs: 0 }]);
});

test("provider help data is valid and maps errors to the right page", () => {
  assert.deepEqual(validateHelpData(), []);
  const key = helpForError("openai", "key");
  const quota = helpForError("openai", "quota");
  assert.match(key.href, /^https:\/\/platform\.openai\.com\//);
  assert.match(quota.href, /^https:\/\/platform\.openai\.com\//);
  assert.equal(helpForError("unknown", "key"), null);
  assert.equal(helpForError("openai", "other"), null);
  for (const entry of Object.values(PROVIDER_HELP)) {
    assert.match(entry.keyPage, /^https:\/\//);
    assert.match(entry.billingPage, /^https:\/\//);
  }
});

test("provider notes are plain text, limited and local", () => {
  assert.equal(cleanNote("  free tier\nresets  daily "), "free tier resets daily");
  assert.equal(cleanNote("x".repeat(400)).length, MAX_NOTE_LENGTH);
  const notes = setNote({}, "openai", "note");
  assert.equal(notes.openai, "note");
  assert.deepEqual(setNote(notes, "openai", "  "), {});
  assert.deepEqual(normalizeNotes({ a: "x", b: "", c: 4 }), { a: "x" });
});

test("chat conflicts keep both versions and newer versions win", () => {
  const local = { id: "c", title: "A", messages: [], updatedAt: 10, version: 2 };
  const remote = { ...local, title: "B", updatedAt: 11, version: 2 };
  assert.equal(resolveChatConflict(local, remote).action, "conflict");
  assert.equal(resolveChatConflict(local, { ...local, version: 3 }).action, "accept");
  assert.equal(resolveChatConflict(local, { ...local, version: 1 }).action, "keep");
  assert.equal(resolveChatConflict(local, { ...local }).action, "same");
  const copy = conflictedCopy(remote, " (copy)", 20);
  assert.notEqual(copy.id, remote.id);
  assert.match(copy.title, /copy/);
  assert.equal(chatVersion(bumpChatVersion(local, 30)), 3);
  assert.equal(chatVersion({}), 1);
});

test("chat writes use a lock when one is available and still work without", async () => {
  let used = false;
  const locks = {
    async request(name, options, callback) {
      used = name === "switchyard.chats.write";
      return callback();
    },
  };
  assert.equal(await withChatLock(async () => 7, { locks }), 7);
  assert.equal(used, true);
  assert.equal(await withChatLock(async () => 8, { locks: null }), 8);
});

test("storage usage breaks down areas and falls back without the API", () => {
  const report = buildUsageReport({
    estimate: { usage: 2048, quota: 8192 },
    chats: [{ title: "a", messages: [] }],
    trash: [],
    drafts: { a: "text" },
    settings: { theme: "dark" },
    cacheNames: ["/js/a.js"],
  });
  assert.equal(report.source, "estimate");
  assert.equal(report.usage, 2048);
  assert.equal(report.percentOfQuota, 25);
  assert.ok(report.areas.chats > 0);
  const fallback = buildUsageReport({ estimate: null, chats: [] });
  assert.equal(fallback.source, "fallback");
  assert.equal(fallback.quota, null);
  assert.equal(formatBytes(0), "0 KB");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.0 MB");
});

test("cleanup preview lists what would go without deleting anything", () => {
  const now = 10_000_000;
  const chats = [
    { id: "old", updatedAt: now - 1000 },
    { id: "new", updatedAt: now + 1000 },
  ];
  assert.deepEqual(chatsBefore(chats, now).map((chat) => chat.id), ["old"]);
  const preview = cleanupPreview({ chats, before: now, trash: [{}, {}], includeTrash: true });
  assert.equal(preview.chatCount, 1);
  assert.equal(preview.trashCount, 2);
  assert.equal(preview.empty, false);
  assert.equal(cleanupPreview({ chats, before: 0 }).empty, true);
});

test("snapshots rotate, validate and prefer the newest valid entry", () => {
  const snapshot = (createdAt, chats = []) => ({ createdAt, chats });
  assert.equal(shouldSnapshot([], { now: 1 }), true);
  assert.equal(shouldSnapshot([snapshot(1000)], { now: 1000 + 100 }), false);
  assert.equal(shouldSnapshot([snapshot(1000)], { now: 1000 + 100, force: true }), true);
  assert.equal(shouldSnapshot([snapshot(1000)], { now: 1000 + 200 * 1024, bytes: 300 * 1024 }), true);
  const rotated = rotateSnapshots([snapshot(1000)], snapshot(2000, [{ title: "t" }]));
  assert.equal(rotated.length, 2);
  assert.equal(rotated[0].createdAt, 2000);
  const many = rotateSnapshots([], snapshot(1), { limit: 2 });
  assert.equal(many.length, 1);
  assert.equal(many[0].id.startsWith("snap-"), true);
  assert.equal(validateSnapshot({ chats: [{ title: "t" }] }), true);
  assert.equal(validateSnapshot({ chats: [], keys: {} }), false);
  assert.equal(validateSnapshot({ chats: [{ nope: 1 }] }), false);
  const latest = latestValidSnapshot([
    { createdAt: 1, chats: [{ title: "a" }] },
    { createdAt: 2, chats: [{ title: "b" }] },
    { createdAt: 3, chats: "broken" },
  ]);
  assert.equal(latest.chats[0].title, "b");
  assert.match(damagedExport({ broken: true }), /switchyard-damaged/);
});

test("snapshot storage keeps three entries and deletes the ones that rotate out", async () => {
  const entries = new Map();
  const store = {
    all: async () => [...entries.values()],
    put: async (snapshot) => entries.set(snapshot.id, snapshot),
    remove: async (id) => entries.delete(id),
    clear: async () => entries.clear(),
  };
  for (let index = 1; index <= 5; index += 1) {
    await takeSnapshot(store, [{ title: `chat ${index}` }], {
      now: index * 86_400_000,
      force: true,
    });
  }
  assert.equal(entries.size, 3);
  const kept = [...entries.values()].sort((left, right) => right.createdAt - left.createdAt);
  assert.deepEqual(kept.map((entry) => entry.chats[0].title), ["chat 5", "chat 4", "chat 3"]);
  assert.equal(kept.some((entry) => "keys" in entry), false);
});

test("settings export carries settings and presets but never keys or chats", () => {
  const settings = normalizeSettings({
    theme: "dark",
    accent: "blue",
    providerNotes: { openai: "note" },
    fallbackOrder: ["openai"],
  });
  const text = buildSettingsExport(settings, [{ id: "p", name: "Preset", prompt: "Do it" }]);
  assert.equal(text.includes("sk-"), false);
  assert.equal(text.includes("\"chats\""), false);
  assert.equal(JSON.parse(text).app, SETTINGS_EXPORT_KIND);
  assert.equal(JSON.parse(text).settings.providerNotes.openai, "note");
  const parsed = parseSettingsImport(text);
  assert.equal(parsed.settings.accent, "blue");
  assert.deepEqual(parsed.settings.seenHints, []);
  assert.equal(parsed.presets[0].name, "Preset");
  assert.throws(() => parseSettingsImport("{}"), /settings export/);
  assert.throws(() => parseSettingsImport(JSON.stringify({ app: SETTINGS_EXPORT_KIND, chats: [] })), /never contains chats/);
});

test("an old settings file is migrated on import", () => {
  const file = JSON.stringify({ app: SETTINGS_EXPORT_KIND, settings: { version: 3, theme: "light" } });
  const parsed = parseSettingsImport(file);
  assert.equal(parsed.settings.version, 7);
  assert.equal(parsed.settings.keyWarning, true);
});

test("settings diff lists changed fields and import keeps the storage mode", () => {
  const current = normalizeSettings({ theme: "light", keyStorageMode: "passphrase" });
  const incoming = normalizeSettings({ theme: "dark", keyStorageMode: "local" });
  const changes = settingsDiff(current, incoming);
  assert.ok(changes.some((entry) => entry.field === "theme"));
  const merged = mergeImportedSettings(current, incoming);
  assert.equal(merged.theme, "dark");
  assert.equal(merged.keyStorageMode, "passphrase");
});

test("notification opt-in needs permission and a hidden tab", () => {
  assert.equal(notificationAction({ enabled: false, permission: "granted" }), "off");
  assert.equal(notificationAction({ enabled: true, permission: "default" }), "request");
  assert.equal(notificationAction({ enabled: true, permission: "denied" }), "denied");
  assert.equal(notificationAction({ enabled: true, permission: "granted" }), "show");
  assert.equal(notificationAction({ enabled: true, permission: "granted", supported: false }), "unsupported");
  assert.equal(shouldAlert({ enabled: true, hidden: true, permission: "granted" }), true);
  assert.equal(shouldAlert({ enabled: true, hidden: false, permission: "granted" }), false);
  assert.equal(shouldAlert({ enabled: false, hidden: true, permission: "granted" }), false);
  assert.equal(statusTitleKey("failed"), "notify.failed");
  assert.equal(statusTitleKey("finished"), "notify.finished");
});

test("favicon transitions only while hidden", () => {
  assert.match(faviconFor("streaming"), /favicon-streaming\.svg$/);
  assert.match(faviconFor("nope"), /favicon\.svg$/);
  assert.equal(shouldSwapFavicon({ hidden: true, state: "streaming", current: "x" }), true);
  assert.equal(shouldSwapFavicon({ hidden: false, state: "streaming", current: "x" }), false);
  assert.equal(shouldSwapFavicon({ hidden: true, state: "idle", current: "x" }), false);
  assert.equal(nextStateAfterReply({ failed: true, hidden: true }), "idle");
  assert.equal(nextStateAfterReply({ failed: false, hidden: true }), "ready");
  assert.equal(nextStateAfterReply({ hidden: false }), "idle");
});

test("hints show once, can be disabled and reset", () => {
  assert.equal(shouldShowHint("palette", { seen: [] }), true);
  assert.equal(shouldShowHint("palette", { seen: ["palette"] }), false);
  assert.equal(shouldShowHint("palette", { enabled: false, seen: [] }), false);
  assert.equal(shouldShowHint("unknown", { seen: [] }), false);
  assert.deepEqual(markHintSeen([], "palette"), ["palette"]);
  assert.deepEqual(markHintSeen(["palette"], "palette"), ["palette"]);
  assert.deepEqual(resetHints(), []);
});

test("text spacing is applied as CSS variables and normalized", () => {
  const values = {};
  const root = {
    style: { setProperty: (name, value) => { values[name] = value; } },
    dataset: {},
  };
  const display = applyDisplay(
    { lineSpacing: "relaxed", letterSpacing: "wide" },
    { documentRef: { documentElement: root } }
  );
  assert.equal(display.lineSpacing, "relaxed");
  assert.equal(values["--line-height"], String(LINE_SPACING_VALUES.relaxed));
  assert.equal(values["--letter-spacing"], "0.02em");
  assert.equal(normalizeDisplay({ lineSpacing: "huge" }).lineSpacing, "default");
});

test("settings schema is version 7 with a migration from version 6", () => {
  const old = { version: 6, theme: "dark", accent: "teal" };
  const migrated = migrateSettings(old);
  assert.equal(migrated.version, 7);
  assert.equal(migrated.theme, "dark");
  assert.equal(migrated.accent, "teal");
  assert.equal(migrated.showTimestamps, true);
  assert.equal(migrated.hideKeyHint, false);
  assert.equal(migrated.keyWarning, true);
  assert.equal(migrated.hintsEnabled, true);
  assert.deepEqual(migrated.seenHints, []);
  assert.equal(migrated.notificationSound, false);
  assert.equal(migrated.notificationDesktop, false);
  assert.equal(migrated.notificationVolume, 0.4);
  assert.equal(migrated.sidebarWidth, 264);
  assert.equal(migrated.sidebarCollapsed, false);
  assert.deepEqual(migrated.providerNotes, {});
  assert.equal(defaultSettings().version, 7);
  const area = createJsonArea(memoryStorage());
  assert.equal(loadSettings(area).version, 7);
  const saved = saveSettings(area, { ...migrated, notificationVolume: 4, sidebarWidth: 5 });
  assert.equal(saved.notificationVolume, 1);
  assert.equal(saved.sidebarWidth, 200);
});

test("all locale files carry the same keys and placeholders", () => {
  const dir = new URL("../locales/", import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  assert.equal(files.length, 6);
  const tables = files.map((name) => JSON.parse(readFileSync(new URL(name, dir), "utf8")));
  const base = tables[0];
  const baseKeys = Object.keys(base).sort();
  for (const table of tables.slice(1)) {
    assert.deepEqual(Object.keys(table).sort(), baseKeys);
  }
  const placeholders = (value) =>
    (String(value).match(/\{(\w+)\}/g) || []).sort().join(",");
  for (let index = 0; index < baseKeys.length; index += 1) {
    const key = baseKeys[index];
    if (typeof base[key] !== "string") continue;
    for (const table of tables.slice(1)) {
      assert.equal(placeholders(table[key]), placeholders(base[key]), `${key} placeholders`);
    }
  }
});
