import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  MAX_PROMPTS,
  allPrompts,
  extractVariables,
  fillVariables,
  groupPrompts,
  loadPrompts,
  normalizePrompt,
  savePrompts,
  searchPrompts,
  starterPrompts,
  validatePrompt,
} from "../js/prompts.js";
import { openPromptsPicker } from "../js/prompts-picker.js";
import { createJsonArea, memoryStorage } from "../js/storage.js";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.HTMLElement = dom.window.HTMLElement;
dom.window.Element.prototype.scrollIntoView = function scrollIntoView() {};

function area() {
  return createJsonArea(memoryStorage());
}

const fakeT = (key) => `[${key}]`;

test("extractVariables finds names in order without duplicates", () => {
  assert.deepEqual(extractVariables("Hi {{ name }}, meet {{topic}} and {{name}}."), ["name", "topic"]);
  assert.deepEqual(extractVariables("No variables here."), []);
  assert.deepEqual(extractVariables("{{9bad}} {{_bad}} {{ok-name}}"), ["ok-name"]);
});

test("fillVariables substitutes values and keeps unfilled placeholders", () => {
  assert.equal(
    fillVariables("Explain {{topic}} in {{ tone }}.", { topic: "gravity" }),
    "Explain gravity in {{ tone }}."
  );
  assert.equal(fillVariables("A {{x}} B {{x}}", { x: "1" }), "A 1 B 1");
  assert.equal(fillVariables("A {{x}}", { x: "" }), "A {{x}}");
});

test("normalizePrompt trims and caps fields, rejects empties", () => {
  assert.equal(normalizePrompt(null), null);
  assert.equal(normalizePrompt({ name: "  ", body: "x" }), null);
  assert.equal(normalizePrompt({ name: "N", body: "  " }), null);
  const prompt = normalizePrompt({
    name: "  My Prompt  ",
    folder: "  Work stuff  ",
    body: "  Hello  ",
  });
  assert.equal(prompt.name, "My Prompt");
  assert.equal(prompt.folder, "Work stuff");
  assert.equal(prompt.body, "Hello");
  assert.ok(prompt.id.startsWith("prompt:"));
  const capped = normalizePrompt({ name: "x".repeat(100), body: "y".repeat(5000) });
  assert.equal(capped.name.length, 60);
  assert.equal(capped.body.length, 4000);
});

test("validatePrompt reports the missing field", () => {
  assert.deepEqual(validatePrompt({ name: "", body: "x" }), { ok: false, reason: "name" });
  assert.deepEqual(validatePrompt({ name: "N", body: "  " }), { ok: false, reason: "body" });
  const result = validatePrompt({ name: " N ", folder: " F ", body: " B " });
  assert.equal(result.ok, true);
  assert.deepEqual(result.prompt, { name: "N", folder: "F", body: "B" });
});

test("groupPrompts puts ungrouped first, then folders A to Z", () => {
  const groups = groupPrompts([
    { id: "1", name: "Zed", folder: "Work", body: "b" },
    { id: "2", name: "Amy", folder: "", body: "b" },
    { id: "3", name: "Bob", folder: "Home", body: "b" },
  ]);
  assert.deepEqual(
    groups.map((group) => group.folder),
    ["", "Home", "Work"]
  );
  assert.equal(groups[0].items[0].name, "Amy");
});

test("searchPrompts matches name, folder and body, ignoring case and accents", () => {
  const prompts = [
    { id: "1", name: "Résumé help", folder: "Work", body: "write a cv" },
    { id: "2", name: "Code", folder: "Dev", body: "review this" },
  ];
  assert.equal(searchPrompts(prompts, "resume").length, 1);
  assert.equal(searchPrompts(prompts, "DEV").length, 1);
  assert.equal(searchPrompts(prompts, "review").length, 1);
  assert.equal(searchPrompts(prompts, "").length, 2);
});

test("save and load round-trip, dedupe and cap at the maximum", () => {
  const store = area();
  const many = Array.from({ length: MAX_PROMPTS + 5 }, (_, index) => ({
    id: `p${index}`,
    name: `P${index}`,
    folder: "",
    body: "b",
  }));
  const saved = savePrompts(store, many);
  assert.equal(saved.length, MAX_PROMPTS);
  assert.deepEqual(loadPrompts(store).length, MAX_PROMPTS);
  const deduped = savePrompts(store, [
    { id: "a", name: "A", folder: "", body: "1" },
    { id: "a", name: "A2", folder: "", body: "2" },
  ]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].name, "A");
});

test("starter prompts are translated and listed before stored prompts", () => {
  const store = area();
  savePrompts(store, [{ id: "u1", name: "Mine", folder: "", body: "hello" }]);
  const starters = starterPrompts(fakeT);
  assert.equal(starters.length, 4);
  assert.ok(starters.every((entry) => entry.starter));
  const all = allPrompts(store, fakeT);
  assert.equal(all.length, 5);
  assert.equal(all[4].name, "Mine");
});

test("picker lists starters and inserts one without variables", () => {
  document.body.innerHTML = "";
  const inserted = [];
  openPromptsPicker({ area: area(), onInsert: (text) => inserted.push(text) });
  const rows = [...document.querySelectorAll(".prompt-row-main")];
  assert.equal(rows.length, 4);
  const plain = rows.find((row) => row.textContent.includes("Summarise"));
  assert.ok(plain);
  plain.click();
  assert.equal(inserted.length, 1);
  assert.ok(inserted[0].startsWith("Summarise the text below"));
  assert.equal(document.querySelector(".prompts-dialog"), null);
});

test("picker asks for variables before inserting", () => {
  document.body.innerHTML = "";
  const store = area();
  savePrompts(store, [
    { id: "v1", name: "Explain", folder: "", body: "Explain {{topic}} simply." },
  ]);
  const inserted = [];
  openPromptsPicker({ area: store, onInsert: (text) => inserted.push(text) });
  const rows = [...document.querySelectorAll(".prompt-row-main")];
  const target = rows.find((row) => row.textContent.includes("Explain"));
  assert.ok(target);
  target.click();
  const input = document.querySelector("#prompts-var-topic");
  assert.ok(input);
  input.value = "black holes";
  const insertButton = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Insert"
  );
  assert.ok(insertButton);
  insertButton.click();
  assert.deepEqual(inserted, ["Explain black holes simply."]);
});

test("picker search filters the list", () => {
  document.body.innerHTML = "";
  const store = area();
  savePrompts(store, [
    { id: "s1", name: "Alpha note", folder: "", body: "aaa" },
    { id: "s2", name: "Beta note", folder: "", body: "bbb" },
  ]);
  openPromptsPicker({ area: store, onInsert: () => {} });
  const search = document.querySelector("#prompts-search");
  search.value = "beta";
  search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  const names = [...document.querySelectorAll(".prompt-row-name")].map((node) => node.textContent);
  assert.deepEqual(names, ["Beta note"]);
});

test("picker editor saves a new prompt into storage", () => {
  document.body.innerHTML = "";
  const store = area();
  openPromptsPicker({ area: store, onInsert: () => {} });
  const newButton = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "New prompt"
  );
  newButton.click();
  document.querySelector("#prompts-edit-name").value = "My template";
  document.querySelector("#prompts-edit-body").value = "Hello {{name}}";
  const saveButton = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Save"
  );
  saveButton.click();
  const stored = loadPrompts(store);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].name, "My template");
  assert.equal(stored[0].body, "Hello {{name}}");
  assert.ok([...document.querySelectorAll(".prompt-row-name")].some((node) => node.textContent === "My template"));
});

test("picker editor rejects a prompt without a name", () => {
  document.body.innerHTML = "";
  const store = area();
  openPromptsPicker({ area: store, onInsert: () => {} });
  const newButton = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "New prompt"
  );
  newButton.click();
  document.querySelector("#prompts-edit-body").value = "Body only";
  const saveButton = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Save"
  );
  saveButton.click();
  assert.equal(loadPrompts(store).length, 0);
  assert.ok(document.querySelector("#prompts-edit-name"));
});
