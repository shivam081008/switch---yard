import test from "node:test";
import assert from "node:assert/strict";

import {
  COMMANDS,
  SHORTCUT_CONVERT,
  SHORTCUT_MODEL,
  SHORTCUT_NEW_CHAT,
  SHORTCUT_PALETTE,
  buildCommandItems,
  commandLabel,
  confirmTextFor,
  formatShortcut,
  getCommand,
  matchesShortcut,
  shortcutCommands,
} from "../js/commands.js";
import { hasTranslation, t } from "../js/i18n.js";
import { createJsonArea, loadSettings, memoryStorage } from "../js/storage.js";

function context(hooks = {}) {
  const area = createJsonArea(memoryStorage());
  return {
    area,
    settings: loadSettings(area),
    hooks,
    palette: { isOpen: () => false },
  };
}

const REQUIRED = [
  "palette.open",
  "chat.new",
  "chat.open",
  "settings.open",
  "settings.keys",
  "settings.fallback",
  "settings.model",
  "settings.appearance",
  "settings.data",
  "model.switch",
  "model.retry",
  "draft.convert",
  "draft.undo",
  "chat.stop",
  "chat.autoSwitch",
  "theme.light",
  "theme.dark",
  "theme.system",
  "theme.toggle",
  "sidebar.toggle",
  "display.font.small",
  "display.font.largest",
  "display.width.narrow",
  "display.width.full",
  "display.compact",
  "language.en",
  "language.auto",
  "data.exportChat",
  "data.exportAll",
  "data.import",
  "chat.rename",
  "chat.delete",
  "data.deleteAll",
  "nav.help",
  "nav.how",
  "nav.privacy",
  "nav.terms",
  "walkthrough.restart",
  "shortcuts.show",
];

test("every required action is registered once", () => {
  const ids = COMMANDS.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, "command ids must be unique");
  for (const id of REQUIRED) assert.ok(ids.includes(id), `missing command ${id}`);
});

test("every command carries a label, keywords, a group and a run function", () => {
  for (const entry of COMMANDS) {
    assert.equal(typeof entry.id, "string");
    assert.ok(entry.id.length > 0);
    assert.equal(typeof entry.labelKey, "string");
    assert.ok(hasTranslation(entry.labelKey), `${entry.id} label key ${entry.labelKey} is not translated`);
    assert.ok(Array.isArray(entry.keywords) && entry.keywords.length > 0, `${entry.id} has no keywords`);
    assert.ok(hasTranslation(entry.group), `${entry.id} group ${entry.group} is not translated`);
    assert.equal(typeof entry.run, "function", `${entry.id} has no run function`);
    assert.equal(commandLabel(entry).includes(entry.labelKey), false, `${entry.id} label did not resolve`);
  }
});

test("no two commands share a shortcut", () => {
  const used = COMMANDS.filter((entry) => entry.shortcut).map((entry) => entry.shortcut);
  assert.equal(new Set(used).size, used.length);
  const palette = getCommand("palette.open");
  const model = getCommand("model.switch");
  const newChat = getCommand("chat.new");
  const convert = getCommand("draft.convert");
  assert.equal(palette.shortcut, SHORTCUT_PALETTE);
  assert.equal(model.shortcut, SHORTCUT_MODEL);
  assert.equal(newChat.shortcut, SHORTCUT_NEW_CHAT);
  assert.equal(convert.shortcut, SHORTCUT_CONVERT);
  assert.equal(SHORTCUT_PALETTE, "Ctrl+K");
  assert.equal(SHORTCUT_MODEL, "Ctrl+Shift+K");
});

test("Ctrl+K no longer belongs to the model picker", () => {
  const k = { key: "k", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false };
  const shiftK = { key: "K", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };
  assert.equal(matchesShortcut(k, SHORTCUT_PALETTE), true);
  assert.equal(matchesShortcut(k, SHORTCUT_MODEL), false);
  assert.equal(matchesShortcut(shiftK, SHORTCUT_MODEL), true);
  assert.equal(matchesShortcut({ ...k, metaKey: true, ctrlKey: false }, SHORTCUT_PALETTE), true);
  assert.equal(matchesShortcut({ ...k, altKey: true }, SHORTCUT_PALETTE), false);
  assert.equal(formatShortcut("Ctrl+Shift+K", { mac: true }), "Cmd+Shift+K");
  assert.equal(formatShortcut("Ctrl+Shift+K", { mac: false }), "Ctrl+Shift+K");
});

test("the shortcut list is built from the registry", () => {
  const rows = shortcutCommands();
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
  assert.equal(byId["palette.open"].shortcut, formatShortcut(SHORTCUT_PALETTE));
  assert.equal(byId["model.switch"].shortcut, formatShortcut(SHORTCUT_MODEL));
  assert.equal(byId["chat.new"].shortcut, formatShortcut(SHORTCUT_NEW_CHAT));
  assert.ok(rows.every((row) => row.label && row.label !== getCommand(row.id).labelKey));
});

test("commands without page hooks are hidden instead of broken", () => {
  const bare = buildCommandItems(context()).map((item) => item.id);
  assert.equal(bare.includes("chat.rename"), false);
  assert.equal(bare.includes("model.switch"), false);
  assert.equal(bare.includes("walkthrough.restart"), false);

  const full = buildCommandItems(
    context({
      renameCurrentChat: () => {},
      deleteCurrentChat: () => {},
      listModels: () => [],
      retryLastReply: () => {},
      convert: () => {},
      undoConvert: () => {},
      stopGenerating: () => {},
      startWalkthrough: () => {},
      currentChat: () => ({ title: "Trip" }),
      hasChat: () => true,
      canRetry: () => true,
      canConvert: () => true,
      canUndo: () => true,
      isStreaming: () => true,
      hasKey: () => true,
    })
  ).map((item) => item.id);
  for (const id of ["chat.rename", "chat.delete", "model.switch", "model.retry", "draft.convert", "draft.undo", "chat.stop", "walkthrough.restart"]) {
    assert.ok(full.includes(id), `expected ${id} when the page supplies its hook`);
  }
});

test("unavailable commands carry a translated reason", () => {
  const items = buildCommandItems(
    context({
      stopGenerating: () => {},
      isStreaming: () => false,
      hasChat: () => false,
      renameCurrentChat: () => {},
    })
  );
  const stop = items.find((item) => item.id === "chat.stop");
  assert.equal(stop.enabled, false);
  assert.equal(stop.reason, t("palette.disabled.streaming"));
  assert.notEqual(stop.reason, "palette.disabled.streaming");
  const rename = items.find((item) => item.id === "chat.rename");
  assert.equal(rename.reason, t("palette.disabled.chat"));
});

test("dangerous commands always confirm and confirmations interpolate", () => {
  for (const entry of COMMANDS.filter((item) => item.danger)) {
    assert.ok(entry.confirm, `${entry.id} is dangerous but has no confirmation`);
  }
  const text = confirmTextFor(getCommand("chat.delete"), { title: "Trip notes" });
  assert.ok(text.title.includes("Trip notes") === false, "the title is not part of the heading");
  assert.ok(text.message.includes("Trip notes"));
  assert.ok(text.confirmLabel.length > 0);
  const all = confirmTextFor(getCommand("data.deleteAll"));
  assert.ok(all.message.length > 0);
  assert.equal(confirmTextFor(getCommand("chat.new")), null);
});

test("palette group and label translations come from the locale files", () => {
  const items = buildCommandItems(context());
  const font = items.find((item) => item.id === "display.font.large");
  assert.equal(font.label, t("command.fontStep", { step: t("settings.display.font.large") }));
  assert.ok(font.label.includes(t("settings.display.font.large")));
  assert.equal(font.groupLabel, t("group.appearance"));
  const language = items.find((item) => item.id === "language.de");
  assert.ok(language.label.includes("Deutsch"));
  assert.equal(getCommand("nope"), null);
});
