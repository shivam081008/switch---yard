import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  createPalette,
  fuzzyScore,
  highlightSegments,
  rankCommands,
  readRecent,
  RECENT_KEY,
} from "../js/palette.js";
import { createJsonArea, memoryStorage } from "../js/storage.js";

const dom = new JSDOM("<!doctype html><html><body><button id=\"opener\">Open</button></body></html>", {
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
dom.window.Element.prototype.scrollIntoView = function scrollIntoView() {};

const ITEMS = [
  {
    id: "alpha",
    label: "New chat",
    keywords: "alpha new chat start conversation",
    group: "group.chat",
    groupLabel: "Chat",
    shortcut: "Ctrl+Shift+O",
    enabled: true,
    reason: "",
    danger: false,
  },
  {
    id: "beta",
    label: "Switch model",
    keywords: "beta model provider switch change",
    group: "group.model",
    groupLabel: "Model",
    shortcut: "Ctrl+Shift+K",
    enabled: false,
    reason: "Add an API key first",
    danger: false,
  },
  {
    id: "gamma",
    label: "Delete all my data",
    keywords: "gamma delete everything erase",
    group: "group.data",
    groupLabel: "Data",
    shortcut: "",
    enabled: true,
    reason: "",
    danger: true,
  },
];

function makePalette({ models = [], onModel } = {}) {
  const area = createJsonArea(memoryStorage());
  const runs = [];
  const palette = createPalette({
    documentRef: document,
    area,
    getItems: () => ITEMS,
    getModels: () => models,
    onRun: (item) => {
      runs.push(item.id);
    },
    onModel,
  });
  return { palette, runs, area };
}

function key(name, extra = {}) {
  return new dom.window.KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...extra,
  });
}

function nextFrame() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("the scorer ranks exact, prefix, word start and subsequence matches in that order", () => {
  const exact = fuzzyScore("chat", "chat");
  const prefix = fuzzyScore("chat", "chats");
  const word = fuzzyScore("chat", "new chat");
  const subsequence = fuzzyScore("chat", "copy handle text");
  assert.ok(exact > prefix, "exact beats prefix");
  assert.ok(prefix > word, "prefix beats a word start");
  assert.ok(word > subsequence, "word start beats a scattered subsequence");
  assert.equal(fuzzyScore("zzz", "chat"), 0);
  assert.equal(fuzzyScore("", "chat"), 1);
});

test("ranking keeps the best match first and recents first when empty", () => {
  const ranked = rankCommands(ITEMS, "switch");
  assert.equal(ranked[0].id, "beta");
  assert.ok(ranked.length < ITEMS.length);

  const recent = rankCommands(ITEMS, "", ["gamma"]);
  assert.equal(recent[0].id, "gamma");
  assert.equal(recent.length, ITEMS.length);
  assert.equal(new Set(recent.map((item) => item.id)).size, ITEMS.length);
  assert.deepEqual(rankCommands(ITEMS, "   "), rankCommands(ITEMS, ""));
});

test("highlight segments mark matched letters without relying on color", () => {
  const segments = highlightSegments("Switch model", "sw");
  assert.equal(segments.map((segment) => segment.text).join(""), "Switch model");
  assert.equal(segments[0].match, true);
  assert.equal(segments[0].text.toLowerCase(), "sw");
  assert.ok(segments.some((segment) => segment.match === false));

  const pieces = highlightSegments("New chat", "nw");
  assert.equal(pieces.filter((piece) => piece.match).length, 2);
  assert.deepEqual(highlightSegments("Chat", ""), [{ text: "Chat", match: false }]);
  assert.deepEqual(highlightSegments("Chat", "xyz"), [{ text: "Chat", match: false }]);
});

test("recent ids are filtered and capped", () => {
  const area = createJsonArea(memoryStorage());
  area.set(RECENT_KEY, ["a", 3, "b", "a"]);
  assert.deepEqual(readRecent(area), ["a", "b"]);
  area.set(RECENT_KEY, "not a list");
  assert.deepEqual(readRecent(area), []);
});

test("the palette is an accessible dialog with a combobox and listbox", () => {
  const { palette } = makePalette();
  const opener = document.getElementById("opener");
  opener.focus();
  palette.open();

  const root = palette.element();
  assert.equal(root.hidden, false);
  assert.equal(root.querySelector(".palette").getAttribute("role"), "dialog");
  assert.equal(root.querySelector(".palette").getAttribute("aria-modal"), "true");
  const input = root.querySelector(".palette-input");
  assert.equal(input.getAttribute("role"), "combobox");
  assert.equal(input.getAttribute("aria-expanded"), "true");
  assert.equal(root.querySelector(".palette-list").getAttribute("role"), "listbox");
  assert.equal(document.activeElement, input);
  assert.equal(input.getAttribute("aria-activedescendant"), "palette-option-0");
  assert.equal(root.querySelectorAll(".palette-option").length, 3);
  assert.equal(root.querySelector("#palette-status").getAttribute("aria-live"), "polite");
  assert.match(root.querySelector("#palette-status").textContent, /3/);
  palette.close();
});

test("arrow keys, Home and End move the active option", () => {
  const { palette } = makePalette();
  palette.open();
  const root = palette.element();
  const input = root.querySelector(".palette-input");

  input.dispatchEvent(key("ArrowDown"));
  assert.equal(input.getAttribute("aria-activedescendant"), "palette-option-1");
  input.dispatchEvent(key("ArrowDown"));
  input.dispatchEvent(key("ArrowDown"));
  assert.equal(input.getAttribute("aria-activedescendant"), "palette-option-0");
  input.dispatchEvent(key("ArrowUp"));
  assert.equal(input.getAttribute("aria-activedescendant"), "palette-option-2");
  input.dispatchEvent(key("Home"));
  assert.equal(input.getAttribute("aria-activedescendant"), "palette-option-0");
  input.dispatchEvent(key("End"));
  assert.equal(input.getAttribute("aria-activedescendant"), "palette-option-2");
  palette.close();
});

test("typing filters, Enter runs the active command and remembers it", async () => {
  const { palette, runs } = makePalette();
  palette.open();
  const root = palette.element();
  const input = root.querySelector(".palette-input");
  input.value = "delete";
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.equal(root.querySelectorAll(".palette-option").length, 1);
  input.dispatchEvent(key("Enter"));
  await nextFrame();
  assert.deepEqual(runs, ["gamma"]);
  assert.equal(palette.isOpen(), false);

  palette.open();
  const first = root.querySelector(".palette-option");
  assert.equal(first.getAttribute("data-command"), "gamma");
  assert.match(root.querySelector("#palette-status").textContent, /3/);
  palette.close();
});

test("a disabled command explains itself and does not run", async () => {
  const { palette, runs } = makePalette();
  palette.open();
  const root = palette.element();
  const input = root.querySelector(".palette-input");
  input.value = "switch model";
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  const row = root.querySelector(".palette-option");
  assert.equal(row.getAttribute("aria-disabled"), "true");
  assert.match(row.textContent, /Add an API key first/);
  input.dispatchEvent(key("Enter"));
  await nextFrame();
  assert.deepEqual(runs, []);
  assert.equal(palette.isOpen(), true);
  assert.equal(root.querySelector("#palette-status").textContent, "Add an API key first");
  palette.close();
});

test("Escape and outside clicks close and return focus, Tab stays inside", () => {
  const { palette } = makePalette();
  const opener = document.getElementById("opener");
  opener.focus();
  palette.open();
  const root = palette.element();
  const input = root.querySelector(".palette-input");

  const tab = key("Tab");
  input.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);

  input.dispatchEvent(key("Escape"));
  assert.equal(palette.isOpen(), false);
  assert.equal(root.hidden, true);
  assert.equal(document.activeElement, opener);

  palette.open();
  root.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true }));
  assert.equal(palette.isOpen(), false);
  assert.equal(document.activeElement, opener);
});

test("the model step lists models and refuses ones without a stored key", async () => {
  const chosen = [];
  const models = [
    { id: "groq", name: "Groq", model: "llama", keyStored: true, status: "ready" },
    { id: "openai", name: "OpenAI", model: "gpt", keyStored: false, status: "not-configured" },
  ];
  const { palette } = makePalette({ models, onModel: (model) => chosen.push(model.id) });
  palette.openModels();
  const root = palette.element();
  const input = root.querySelector(".palette-input");
  assert.equal(root.querySelectorAll(".palette-option").length, 2);
  assert.equal(root.querySelector(".palette-option").getAttribute("aria-disabled"), null);
  input.dispatchEvent(key("ArrowDown"));
  assert.equal(input.getAttribute("aria-activedescendant"), "palette-option-1");
  input.dispatchEvent(key("Enter"));
  await nextFrame();
  assert.deepEqual(chosen, []);
  assert.equal(palette.isOpen(), true);
  input.dispatchEvent(key("ArrowUp"));
  input.dispatchEvent(key("Enter"));
  await nextFrame();
  assert.deepEqual(chosen, ["groq"]);
  assert.equal(palette.isOpen(), false);
});
