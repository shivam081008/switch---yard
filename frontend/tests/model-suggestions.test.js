import test from "node:test";
import assert from "node:assert/strict";

import { resolveModelChoice } from "../js/model-suggestions.js";

test("resolveModelChoice keeps a typed model the provider still lists", () => {
  assert.deepEqual(
    resolveModelChoice("openai/gpt-oss-20b", ["openai/gpt-oss-20b", "qwen/qwen3-32b"], "qwen/qwen3-32b"),
    { model: "openai/gpt-oss-20b", changed: false }
  );
});

test("resolveModelChoice replaces a retired model with the suggestion", () => {
  assert.deepEqual(
    resolveModelChoice(
      "llama-3.3-70b-versatile",
      ["openai/gpt-oss-20b", "openai/gpt-oss-120b"],
      "openai/gpt-oss-20b"
    ),
    { model: "openai/gpt-oss-20b", changed: true }
  );
});

test("resolveModelChoice fills an empty field with the first listed model", () => {
  assert.deepEqual(resolveModelChoice("", ["qwen/qwen3-32b"], "qwen/qwen3-32b"), {
    model: "qwen/qwen3-32b",
    changed: true,
  });
  assert.deepEqual(resolveModelChoice("   ", ["qwen/qwen3-32b"], null), {
    model: "qwen/qwen3-32b",
    changed: true,
  });
});

test("resolveModelChoice ignores a suggestion the provider did not list", () => {
  assert.deepEqual(
    resolveModelChoice("typo-model", ["qwen/qwen3-32b"], "not-listed-model"),
    { model: "qwen/qwen3-32b", changed: true }
  );
});

test("resolveModelChoice keeps the typed model when the list is empty", () => {
  assert.deepEqual(resolveModelChoice("my-model", [], null), {
    model: "my-model",
    changed: false,
  });
  assert.deepEqual(resolveModelChoice("", [], null), { model: "", changed: false });
});
