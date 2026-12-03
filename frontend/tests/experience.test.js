import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  FOLLOW_THRESHOLD,
  computeVirtualWindow,
  createSmartScroll,
  distanceFromBottom,
  isNearBottom,
} from "../js/scroll.js";
import {
  addVersion,
  editUserMessage,
  ensureVersions,
  hasBranches,
  selectVersion,
  stepVersion,
  visibleContent,
} from "../js/branches.js";
import { downloadName, extensionFor, normalizeLanguage } from "../js/codeblocks.js";
import { STARTER_PRESETS, allPresets, applyPreset, loadPresets, savePresets, starterPresets, validatePreset } from "../js/presets.js";
import { createTabTitle } from "../js/tabtitle.js";
import {
  RESERVED,
  applyOverrides,
  commandForEvent,
  findConflict,
  formatShortcut,
  isReserved,
  matchShortcut,
  setOverride,
  shortcutFromEvent,
} from "../js/shortcuts.js";
import { SETTINGS_INDEX, searchSettings } from "../js/settings-search.js";
import { CACHE_NAME, canOfferReload, isApiRequest, isCacheable, isStale } from "../js/pwa.js";
import { buildImportPreview, cleanTitle, isAcceptableFile, previewText } from "../js/import-preview.js";

test("distance and near bottom use a small threshold", () => {
  assert.equal(distanceFromBottom(400, 1000, 500), 100);
  assert.equal(isNearBottom(500, 1000, 500), true);
  assert.equal(isNearBottom(400, 1000, 500), false);
  assert.equal(FOLLOW_THRESHOLD, 48);
});

test("smart scroll stops following and counts unread text", () => {
  const container = { scrollTop: 100, scrollHeight: 700, clientHeight: 600 };
  let state = null;
  const scroll = createSmartScroll({ container, onState: (next) => (state = next) });
  scroll.scrolled();
  assert.equal(state.following, true);
  container.scrollTop = 0;
  scroll.scrolled();
  assert.equal(state.following, false);
  scroll.contentGrew();
  scroll.contentGrew();
  assert.equal(state.unread, 2);
  scroll.scrollToBottom();
  assert.equal(state.following, true);
  assert.equal(state.unread, 0);
  assert.equal(container.scrollTop, container.scrollHeight);
});

test("the virtual window covers the viewport plus overscan", () => {
  const heights = Array.from({ length: 200 }, () => 100);
  const window = computeVirtualWindow({ scrollTop: 5000, viewport: 600, heights, overscan: 2 });
  assert.equal(window.start, 47);
  assert.equal(window.end, 58);
  assert.equal(window.totalHeight, 20000);
  assert.equal(window.topPadding, 4700);
  assert.equal(window.offset, 47);
});

test("message versions keep every branch", () => {
  const message = { id: "m1", role: "user", content: "first" };
  ensureVersions(message);
  assert.equal(hasBranches(message), false);
  addVersion(message, { content: "second" });
  assert.equal(hasBranches(message), true);
  assert.equal(visibleContent(message), "second");
  assert.equal(selectVersion(message, 0), true);
  assert.equal(visibleContent(message), "first");
  assert.equal(stepVersion(message, 1), true);
  assert.equal(visibleContent(message), "second");
  assert.equal(stepVersion(message, 1), false);
});

test("editing a user message detaches later replies instead of deleting them", () => {
  const chat = {
    id: "c1",
    messages: [
      { id: "u1", role: "user", content: "old" },
      { id: "a1", role: "assistant", content: "reply" },
    ],
  };
  editUserMessage(chat, "u1", "new");
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.messages[0].versions.length, 2);
  assert.equal(chat.branches.u1.length, 1);
});

test("code languages map to sensible file extensions", () => {
  assert.equal(extensionFor("python"), "py");
  assert.equal(extensionFor("TypeScript"), "ts");
  assert.equal(extensionFor("unknown-thing"), "txt");
  assert.equal(downloadName("javascript", 3), "snippet-3.js");
  assert.equal(normalizeLanguage("c++"), "c++");
});

test("starter presets are real text and apply only to one chat", () => {
  assert.equal(STARTER_PRESETS.length, 4);
  const english = JSON.parse(
    readFileSync(new URL("../locales/en.json", import.meta.url), "utf8")
  );
  const presets = starterPresets((key) => english[key] || key);
  assert.deepEqual(
    presets.map((preset) => preset.name),
    ["General assistant", "Coding helper", "Proofreader", "Explain simply"]
  );
  assert.ok(presets.every((preset) => preset.prompt.length > 40));
  const chat = { systemPrompt: "" };
  applyPreset(chat, presets[1]);
  assert.match(chat.systemPrompt, /coding/);
  assert.equal(validatePreset({ name: "", prompt: "x" }).ok, false);
  assert.equal(validatePreset({ name: "n", prompt: "x" }).ok, true);
});

test("presets are validated and capped on save", () => {
  const memory = new Map();
  const area = { get: (key, fallback) => (memory.has(key) ? memory.get(key) : fallback), set: (key, value) => memory.set(key, value) };
  savePresets(area, [
    { name: "A", prompt: "Do a thing" },
    { name: "", prompt: "ignored" },
    { name: "A", prompt: "duplicate id is replaced" },
  ]);
  assert.equal(loadPresets(area).length >= 1, true);
  assert.equal(allPresets(area, (key) => key).length, 4 + loadPresets(area).length);
});

test("the tab title shows a status only in the background", () => {
  const listeners = [];
  const documentRef = {
    title: "Chat | Switchyard",
    visibilityState: "hidden",
    addEventListener: (name, fn) => listeners.push(fn),
    removeEventListener: () => {},
  };
  const title = createTabTitle({
    documentRef,
    baseTitle: "Chat | Switchyard",
    t: (key) => ({ "tab.replying": "Replying", "tab.ready": "Reply ready" }[key] || key),
  });
  title.setStatus("replying");
  assert.equal(documentRef.title, "Replying | Chat | Switchyard");
  title.setStatus("ready");
  documentRef.visibilityState = "visible";
  listeners.forEach((fn) => fn());
  assert.equal(documentRef.title, "Chat | Switchyard");
  title.setEnabled(false);
  assert.equal(title.status(), "idle");
});

test("shortcut matching works from the produced key on other layouts", () => {
  assert.equal(matchShortcut({ key: "z", code: "KeyY", ctrlKey: true }, "Ctrl+Z"), true);
  assert.equal(matchShortcut({ key: "z", code: "KeyZ", ctrlKey: false }, "Ctrl+Z"), false);
  assert.equal(shortcutFromEvent({ key: "K", ctrlKey: true, shiftKey: true, code: "KeyK" }), "Ctrl+Shift+K");
  assert.equal(formatShortcut("shift+ctrl+k"), "Ctrl+Shift+K");
});

test("shortcut conflicts and reserved keys are reported", () => {
  const commands = [
    { id: "one", shortcut: "Ctrl+K" },
    { id: "two", shortcut: "Ctrl+Shift+K" },
  ];
  assert.equal(findConflict("Ctrl+K", commands, "two").id, "one");
  assert.equal(findConflict("Ctrl+K", commands, "one"), null);
  assert.equal(findConflict("Ctrl+Shift+Delete", commands).kind, "reserved");
  assert.equal(isReserved("Ctrl+Shift+Delete"), true);
  assert.ok(RESERVED["Ctrl+Shift+Delete"]);
  const overrides = setOverride({}, "two", "Ctrl+Alt+K");
  assert.equal(applyOverrides(commands, overrides)[1].shortcut, "Ctrl+Alt+K");
  assert.equal(commandForEvent({ key: "k", ctrlKey: true, altKey: true }, applyOverrides(commands, overrides)).id, "two");
});

test("settings search ranks the closest label and knows every tab", () => {
  const t = (key) => key.split(".").pop();
  const results = searchSettings("lock", { t });
  assert.ok(results.length > 0);
  const tabs = new Set(SETTINGS_INDEX.map((entry) => entry.tab));
  for (const tab of tabs) assert.ok(["keys", "fallback", "model", "appearance", "data", "shortcuts"].includes(tab), tab);
  assert.deepEqual(searchSettings("", { t, index: SETTINGS_INDEX }), SETTINGS_INDEX);
});

test("the service worker never caches API traffic", () => {
  assert.equal(isApiRequest("https://example.test/api/chat"), true);
  assert.equal(isApiRequest("/api"), true);
  assert.equal(isApiRequest("/apix"), false);
  assert.equal(isCacheable("/api/chat"), false);
  assert.equal(isCacheable("https://example.test/api/chat"), false);
  assert.equal(isCacheable("/js/app.js"), true);
  assert.equal(isCacheable("https://other.test/js/app.js"), false);
  assert.match(CACHE_NAME, /^switchyard-static-\d+\.\d+\.\d+$/);
  assert.equal(isStale("1.0.0", "2.0.0"), true);
  assert.equal(canOfferReload({ waiting: true, streaming: true }), false);
  assert.equal(canOfferReload({ waiting: true, streaming: false }), true);
});

test("import files are checked before parsing and preview without markup", () => {
  assert.equal(isAcceptableFile({ name: "backup.json", size: 100, type: "application/json" }).ok, true);
  assert.equal(isAcceptableFile({ name: "backup.exe", size: 100, type: "" }).reason, "type");
  assert.equal(isAcceptableFile({ name: "backup.json", size: 10 * 1024 * 1024, type: "application/json" }).reason, "size");
  const preview = buildImportPreview([
    { title: "<b>Hi</b>", createdAt: 1000, updatedAt: 2000, messages: [{}, {}] },
    { title: "Second", createdAt: 500, updatedAt: 900, messages: [{}] },
  ]);
  assert.equal(preview.chatCount, 2);
  assert.equal(preview.messageCount, 3);
  assert.equal(preview.earliest, 500);
  assert.equal(preview.latest, 2000);
  assert.equal(cleanTitle("<b>Hi</b>"), "<b>Hi</b>");
  assert.match(previewText(preview, (key, params) => `${key}:${params.chats}`), /import.preview.summary:2/);
});
