import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  DraftConverter,
  EnhanceFailure,
  canConvert,
  convertDraft,
  prefersReducedMotion,
} from "../js/enhance.js";

const ENTRY_A = { providerId: "groq", name: "Groq", model: "llama", keyStored: true, status: "ready" };
const ENTRY_B = {
  providerId: "mistral",
  name: "Mistral",
  model: "small",
  keyStored: true,
  status: "ready",
};

function rateLimited() {
  const error = new Error("quota");
  error.status = 429;
  return error;
}

function makeDom() {
  return new JSDOM(
    `<form id="composer"><div class="composer-box"><textarea id="composer-input"></textarea></div></form>`,
    { url: "https://switchyard.test/" }
  );
}

test("conversion is disabled without a draft, a model, or while busy", () => {
  assert.equal(canConvert({ text: "hello", hasProvider: true }), true);
  assert.equal(canConvert({ text: "   ", hasProvider: true }), false);
  assert.equal(canConvert({ text: "hello", hasProvider: false }), false);
  assert.equal(canConvert({ text: "hello", hasProvider: true, streaming: true }), false);
  assert.equal(canConvert({ text: "hello", hasProvider: true, busy: true }), false);
  assert.equal(canConvert(), false);
});

test("a failed model moves to the next configured one", async () => {
  const calls = [];
  const result = await convertDraft({
    entries: [ENTRY_A, ENTRY_B],
    startId: "groq",
    order: ["groq", "mistral"],
    text: "plan a trip",
    request: async (entry) => {
      calls.push(entry.providerId);
      if (entry.providerId === "groq") throw rateLimited();
      return "Goal: plan a trip.";
    },
  });
  assert.deepEqual(calls, ["groq", "mistral"]);
  assert.equal(result.prompt, "Goal: plan a trip.");
  assert.equal(result.entry.providerId, "mistral");
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].reason, "rate limit reached");
  assert.ok(result.cooldowns.groq > Date.now(), "the failing model is cooling down");
});

test("a request level error stops without trying another model", async () => {
  const calls = [];
  await assert.rejects(
    () =>
      convertDraft({
        entries: [ENTRY_A, ENTRY_B],
        startId: "groq",
        order: ["groq", "mistral"],
        text: "plan a trip",
        request: async (entry) => {
          calls.push(entry.providerId);
          const error = new Error("blocked");
          error.status = 400;
          throw error;
        },
      }),
    (error) => error instanceof EnhanceFailure
  );
  assert.deepEqual(calls, ["groq"]);
});

test("an empty rewrite is treated as a failed model", async () => {
  await assert.rejects(
    () =>
      convertDraft({
        entries: [ENTRY_A],
        startId: "groq",
        text: "hello",
        request: async () => "   ",
      }),
    (error) => error instanceof EnhanceFailure && /Groq/.test(error.message)
  );
});

test("a cancelled conversion stops at once", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () =>
      convertDraft({
        entries: [ENTRY_A],
        startId: "groq",
        text: "hello",
        signal: controller.signal,
        request: async () => "never",
      }),
    (error) => error.name === "AbortError"
  );
});

test("undo restores the exact original draft", () => {
  const dom = makeDom();
  const doc = dom.window.document;
  const input = doc.querySelector("#composer-input");
  const box = doc.querySelector(".composer-box");
  const converter = new DraftConverter(input, { box, documentRef: doc });

  const original = "  keep my\nspacing\tand case  ";
  input.value = original;
  converter.remember(original);
  converter.swap("Goal: keep spacing.", { animate: false });
  assert.equal(input.value, "Goal: keep spacing.");
  assert.equal(converter.canUndo(), true);

  assert.equal(converter.undo(), true);
  assert.equal(input.value, original);
  assert.equal(converter.canUndo(), false);
  assert.equal(converter.undo(), false);
});

test("the cross-fade overlay is skipped when animation is off", () => {
  const dom = makeDom();
  const doc = dom.window.document;
  const input = doc.querySelector("#composer-input");
  const box = doc.querySelector(".composer-box");
  const converter = new DraftConverter(input, { box, documentRef: doc });
  input.value = "old text";
  converter.remember("old text");

  converter.swap("new text", { animate: false });
  assert.equal(input.value, "new text");
  assert.equal(box.querySelector(".composer-ghost"), null);
  assert.equal(input.style.opacity, "");
  assert.equal(box.classList.contains("is-highlight"), true);
  converter.reset();
  assert.equal(box.classList.contains("is-highlight"), false);
});

test("the cross-fade shows the old text over the new one", () => {
  const dom = makeDom();
  const doc = dom.window.document;
  const input = doc.querySelector("#composer-input");
  const box = doc.querySelector(".composer-box");
  const converter = new DraftConverter(input, { box, documentRef: doc });
  input.value = "old text";
  converter.remember("old text");

  converter.swap("new text", { animate: true });
  assert.equal(input.value, "new text");
  const ghost = box.querySelector(".composer-ghost");
  assert.ok(ghost, "the old draft is shown while the box fades");
  assert.equal(ghost.textContent, "old text");
  converter.reset();
  assert.equal(box.querySelector(".composer-ghost"), null);
  assert.equal(input.style.opacity, "");
});

test("reduced motion is read from the media query", () => {
  const reduce = () => ({ matches: true });
  const allow = () => ({ matches: false });
  assert.equal(prefersReducedMotion(reduce), true);
  assert.equal(prefersReducedMotion(allow), false);
  assert.equal(prefersReducedMotion(undefined), false);
});

test("conversion never submits the form or writes chat history", async () => {
  const dom = makeDom();
  const doc = dom.window.document;
  const input = doc.querySelector("#composer-input");
  const box = doc.querySelector(".composer-box");
  const form = doc.querySelector("#composer");
  let submits = 0;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submits += 1;
  });

  input.value = "draft";
  const converter = new DraftConverter(input, { box, documentRef: doc });
  const result = await convertDraft({
    entries: [ENTRY_A],
    startId: "groq",
    text: "draft",
    request: async () => "Goal: draft.",
  });
  converter.remember("draft");
  converter.swap(result.prompt, { animate: prefersReducedMotion(undefined) });

  assert.equal(submits, 0);
  assert.equal(input.value, "Goal: draft.");
  assert.equal(dom.window.localStorage.length, 0);
});
