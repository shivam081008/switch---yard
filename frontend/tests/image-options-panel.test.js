import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

import { ASPECT_PRESETS } from "../js/image-options.js";
import { buildOptionsPanel } from "../js/image-ui.js";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.Element = dom.window.Element;
globalThis.HTMLElement = dom.window.HTMLElement;

const root = dirname(fileURLToPath(import.meta.url));

test("every aspect preset has a sized shape rule in the stylesheet", () => {
  const css = readFileSync(join(root, "..", "css", "components.css"), "utf8");
  for (const preset of ASPECT_PRESETS) {
    assert.match(
      css,
      new RegExp(`\\.aspect-shape\\[data-aspect="${preset.id.replace(":", "\\:")}"\\]`),
      `missing shape rule for ${preset.id}`,
    );
  }
});

function buildPanel(entry, options) {
  const seen = [];
  const panel = buildOptionsPanel({
    entry,
    options,
    onChange: (next) => seen.push(next),
    onReset: () => ({ aspectRatio: "1:1", size: "1024x1024", count: 1 }),
  });
  document.body.append(panel);
  return { panel, seen };
}

test("picking an aspect ratio keeps the count and seed already chosen", () => {
  const { panel, seen } = buildPanel(
    { supports: ["aspect_ratio", "count", "negative_prompt", "seed"] },
    { aspectRatio: "1:1", size: "1024x1024", count: 1, seed: "42" },
  );
  const countInput = panel.querySelector("#image-count");
  countInput.value = "3";
  countInput.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  const buttons = panel.querySelectorAll(".aspect-button");
  assert.equal(buttons.length, ASPECT_PRESETS.length);
  buttons[1].click();
  const last = seen[seen.length - 1];
  assert.equal(last.aspectRatio, "16:9");
  assert.equal(last.count, 3);
  assert.equal(last.seed, "42");
  assert.equal(last.size, "1344x768");
  assert.equal(buttons[1].getAttribute("aria-pressed"), "true");
});

test("picking an aspect ratio updates the visible size field", () => {
  const { panel } = buildPanel(
    { supports: ["size", "count"] },
    { aspectRatio: "1:1", size: "1024x1024", count: 1 },
  );
  const sizeInput = panel.querySelector("#image-size");
  assert.equal(sizeInput.value, "1024x1024");
  panel.querySelectorAll(".aspect-button")[3].click();
  assert.equal(sizeInput.value, "1152x864");
});
