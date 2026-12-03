import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  TOTAL_STEPS,
  WALKTHROUGH_PROGRESS_KEY,
  closeWalkthrough,
  isWalkthroughOpen,
  openWalkthrough,
  shouldShowWalkthrough,
} from "../js/walkthrough.js";
import {
  ACTIVE_MODEL_KEY,
  PROVIDERS_KEY,
  SETTINGS_KEY,
  createJsonArea,
  defaultSettings,
  loadProviderConfigs,
  loadSettings,
  memoryStorage,
  saveSettings,
} from "../js/storage.js";

const dom = new JSDOM(
  "<!doctype html><html><body><textarea id=\"composer-input\"></textarea></body></html>",
  { url: "http://localhost/" }
);
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.Event = dom.window.Event;

function makeVault(initial = {}) {
  const stored = { ...initial };
  const calls = [];
  return {
    stored,
    calls,
    async getKeys() {
      return { ...stored };
    },
    async setKey(id, key) {
      calls.push({ id, key });
      stored[id] = key;
    },
  };
}

function makeAreas() {
  const area = createJsonArea(memoryStorage());
  const sessionArea = createJsonArea(memoryStorage());
  return { area, sessionArea };
}

function open(options = {}) {
  const { area, sessionArea } = options.areas || makeAreas();
  const vault = options.vault || makeVault();
  const finished = [];
  const handle = openWalkthrough({
    area,
    sessionArea,
    vault,
    documentRef: document,
    onFinish: (result) => finished.push(result),
    ...options,
  });
  return { handle, area, sessionArea, vault, finished, dialog: handle.dialog };
}

function click(node) {
  node.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
}

test("the walkthrough is offered only when it is unfinished and no key exists", async () => {
  const { area } = makeAreas();
  assert.equal(await shouldShowWalkthrough({ area, vault: makeVault() }), true);
  assert.equal(
    await shouldShowWalkthrough({ area, vault: makeVault({ groq: "gsk_x" }) }),
    false
  );
  saveSettings(area, { ...defaultSettings(), walkthroughDone: true });
  assert.equal(
    await shouldShowWalkthrough({ area, vault: makeVault({ groq: "gsk_x" }) }),
    false
  );
});

test("it opens on the welcome step with the count, provider choice and keyboard focus", () => {
  const { dialog, area } = open();
  assert.equal(isWalkthroughOpen(), true);
  assert.equal(dialog.getAttribute("role") || "dialog", "dialog");
  assert.equal(dialog.querySelector("#walkthrough-title").textContent, "Welcome");
  assert.equal(
    dialog.querySelector("#walkthrough-progress").textContent,
    `Step 1 of ${TOTAL_STEPS}`
  );
  const back = dialog.querySelector(".walkthrough-nav .btn");
  assert.equal(back.disabled, true);
  assert.equal(back.hidden, true);
  assert.equal(document.activeElement, dialog.querySelector("#walkthrough-title"));

  click(dialog.querySelector(".walkthrough-nav .btn-primary"));
  assert.equal(dialog.querySelector("#walkthrough-title").textContent, "Choose a provider");
  const radios = [...dialog.querySelectorAll("input[type=radio]")];
  assert.ok(radios.length > 1);
  assert.equal(radios[0].value, "google", "a free tier provider is first");
  assert.equal(radios[0].checked, true);
  assert.match(radios[0].closest("label").textContent, /Google Gemini/);
  assert.equal(loadSettings(area).walkthroughDone, false);
  closeWalkthrough();
});

test("step three links to the key page safely and step four blocks until tested", () => {
  const areas = makeAreas();
  areas.sessionArea.set(WALKTHROUGH_PROGRESS_KEY, {
    step: 3,
    providerId: "groq",
    model: "llama-3.3-70b-versatile",
  });
  const first = open({ areas });
  const link = first.dialog.querySelector("a[href]");
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noopener noreferrer");
  assert.match(link.getAttribute("href"), /^https:\/\/console\.groq\.com\//);
  closeWalkthrough();

  areas.sessionArea.set(WALKTHROUGH_PROGRESS_KEY, {
    step: 4,
    providerId: "groq",
    model: "llama-3.3-70b-versatile",
  });
  const { dialog, vault, sessionArea } = open({ areas });
  const next = dialog.querySelector(".walkthrough-nav .btn-primary");
  assert.equal(dialog.querySelector("#walkthrough-title").textContent, "Paste the key");
  assert.equal(next.disabled, true);
  click(next);
  assert.equal(dialog.querySelector("#walkthrough-progress").textContent, `Step 4 of ${TOTAL_STEPS}`);

  const keyInput = dialog.querySelector("#walkthrough-key");
  keyInput.value = "gsk_walkthrough_value";
  keyInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.equal(vault.calls.length, 0, "the key is not stored before finishing");
  assert.equal(next.disabled, true, "typing alone does not unlock the step");

  click(dialog.querySelector(".walkthrough-test .btn-quiet"));
  assert.equal(next.disabled, false, "Skip testing allows the next step");
  assert.equal(sessionArea.get(WALKTHROUGH_PROGRESS_KEY).step, 4);
  closeWalkthrough();
});

test("the panel resumes where it stopped and remembers progress", () => {
  const areas = makeAreas();
  areas.sessionArea.set(WALKTHROUGH_PROGRESS_KEY, {
    step: 5,
    providerId: "groq",
    model: "llama-3.3-70b-versatile",
  });
  const { dialog, sessionArea } = open({ areas });
  assert.equal(dialog.querySelector("#walkthrough-title").textContent, "Add a backup?");
  assert.match(dialog.querySelector("#walkthrough-progress").textContent, /Step 5 of 6/);

  click(dialog.querySelector(".walkthrough-nav .btn"));
  assert.equal(sessionArea.get(WALKTHROUGH_PROGRESS_KEY).step, 4);
  assert.equal(dialog.querySelector("#walkthrough-title").textContent, "Paste the key");
  closeWalkthrough();
});

test("skipping finishes the walkthrough, clears progress and never nags again", async () => {
  const { dialog, area, sessionArea, vault } = open();
  const skip = dialog.querySelector(".walkthrough-actions .btn-quiet");
  click(skip);
  assert.equal(isWalkthroughOpen(), false);
  assert.equal(dialog.parentNode, null);
  assert.equal(loadSettings(area).walkthroughDone, true);
  assert.equal(sessionArea.get(WALKTHROUGH_PROGRESS_KEY, null), null);
  assert.equal(vault.calls.length, 0);
  assert.equal(await shouldShowWalkthrough({ area, vault }), false);
});

test("Escape skips the panel as well", () => {
  const { dialog, area } = open();
  document.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })
  );
  assert.equal(isWalkthroughOpen(), false);
  assert.equal(dialog.parentNode, null);
  assert.equal(loadSettings(area).walkthroughDone, true);
});

test("finishing saves the tested key, sets the active model and focuses the composer", async () => {
  const areas = makeAreas();
  areas.sessionArea.set(WALKTHROUGH_PROGRESS_KEY, {
    step: 6,
    providerId: "groq",
    model: "llama-3.3-70b-versatile",
  });
  const { dialog, area, vault, finished } = open({ areas });
  const keyInput = dialog.querySelector("#walkthrough-key");
  assert.equal(keyInput, null, "step six has no key field");

  // Move back to the key step, enter a key, skip the test, then finish.
  click(dialog.querySelector(".walkthrough-nav .btn"));
  click(dialog.querySelector(".walkthrough-nav .btn"));
  const field = dialog.querySelector("#walkthrough-key");
  field.value = "gsk_finished_value";
  field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  click(dialog.querySelector(".walkthrough-test .btn-quiet"));

  click(dialog.querySelector(".walkthrough-nav .btn-primary")); // step 5
  click(dialog.querySelector(".walkthrough-nav .btn-primary")); // step 6
  assert.equal(dialog.querySelector(".walkthrough-nav .btn-primary").textContent, "Finish");
  click(dialog.querySelector(".walkthrough-nav .btn-primary"));

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(vault.calls, [{ id: "groq", key: "gsk_finished_value" }]);
  assert.equal(area.get(ACTIVE_MODEL_KEY), "groq");
  assert.equal(loadProviderConfigs(area).groq.model, "llama-3.3-70b-versatile");
  assert.equal(loadSettings(area).walkthroughDone, true);
  assert.equal(area.get(PROVIDERS_KEY).groq.model, "llama-3.3-70b-versatile");
  assert.deepEqual(finished, [{ providerId: "groq", tested: false }]);
  assert.match(document.querySelector("#composer-input").value, /\w/);
  assert.equal(document.activeElement, document.querySelector("#composer-input"));
});

test("a saved progress entry for an unknown provider starts over", () => {
  const areas = makeAreas();
  areas.sessionArea.set(WALKTHROUGH_PROGRESS_KEY, {
    step: 4,
    providerId: "retired-provider",
    model: "old",
  });
  const { dialog, area } = open({ areas });
  assert.equal(dialog.querySelector("#walkthrough-title").textContent, "Welcome");
  assert.equal(loadSettings(area).walkthroughDone, false);
  closeWalkthrough();
});
