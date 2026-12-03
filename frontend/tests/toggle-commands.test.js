import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { getCommand } from "../js/commands.js";
import { createJsonArea, loadSettings, memoryStorage } from "../js/storage.js";

const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.localStorage = dom.window.localStorage;
globalThis.matchMedia =
  dom.window.matchMedia?.bind(dom.window) ??
  (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

function context(hooks = {}) {
  const area = createJsonArea(memoryStorage());
  return {
    area,
    settings: loadSettings(area),
    hooks,
    palette: { isOpen: () => false },
  };
}

function wireSidebar() {
  document.body.innerHTML = "";
  document.body.classList.remove("sidebar-collapsed");
  const aside = document.createElement("aside");
  aside.id = "chat-sidebar";
  const toggle = document.createElement("button");
  toggle.id = "sidebar-toggle";
  const collapse = document.createElement("button");
  collapse.id = "sidebar-collapse";
  document.body.append(aside, toggle, collapse);
  toggle.addEventListener("click", () => document.body.classList.remove("sidebar-collapsed"));
  collapse.addEventListener("click", () => document.body.classList.add("sidebar-collapsed"));
  return { toggle, collapse };
}

test("sidebar.toggle reuses the toolbar buttons to collapse and expand", () => {
  const { toggle, collapse } = wireSidebar();
  const entry = getCommand("sidebar.toggle");
  assert.equal(entry.shortcut, "Ctrl+Shift+E");
  assert.equal(entry.visible(), true);

  let toggled = 0;
  let collapsed = 0;
  toggle.addEventListener("click", () => {
    toggled += 1;
  });
  collapse.addEventListener("click", () => {
    collapsed += 1;
  });

  entry.run();
  assert.equal(collapsed, 1);
  assert.equal(document.body.classList.contains("sidebar-collapsed"), true);

  entry.run();
  assert.equal(toggled, 1);
  assert.equal(document.body.classList.contains("sidebar-collapsed"), false);
});

test("sidebar.toggle is hidden where there is no chat sidebar", () => {
  document.body.innerHTML = "";
  assert.equal(getCommand("sidebar.toggle").visible(), false);
});

test("theme.toggle flips between light and dark and saves the choice", () => {
  const entry = getCommand("theme.toggle");
  const ctx = context();

  entry.run(ctx);
  assert.equal(document.documentElement.getAttribute("data-theme"), "dark");
  assert.equal(loadSettings(ctx.area).theme, "dark");

  entry.run(ctx);
  assert.equal(document.documentElement.getAttribute("data-theme"), "light");
  assert.equal(loadSettings(ctx.area).theme, "light");
});
