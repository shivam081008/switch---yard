import test from "node:test";
import assert from "node:assert/strict";

import {
  CHAT_WIDTHS,
  FONT_SIZES,
  applyDisplay,
  chatWidthFor,
  fontScaleFor,
  normalizeDisplay,
  resetDisplay,
  resetDisplayValues,
  stepChatWidth,
  stepFontSize,
} from "../js/display.js";

function fakeDocument() {
  const variables = {};
  return {
    variables,
    documentElement: {
      style: {
        setProperty(name, value) {
          variables[name] = value;
        },
      },
      dataset: {},
    },
  };
}

test("the five font steps scale the root variable in order", () => {
  assert.deepEqual(FONT_SIZES, ["small", "default", "large", "larger", "largest"]);
  const scales = FONT_SIZES.map((step) => fontScaleFor(step));
  for (let index = 1; index < scales.length; index += 1) {
    assert.ok(scales[index] > scales[index - 1], `${FONT_SIZES[index]} must be larger than the step before`);
  }
  assert.equal(fontScaleFor("default"), 1);
  assert.equal(fontScaleFor("nonsense"), 1);
});

test("the four chat widths map to a max width variable", () => {
  assert.deepEqual(CHAT_WIDTHS, ["narrow", "default", "wide", "full"]);
  assert.equal(chatWidthFor("narrow"), "560px");
  assert.equal(chatWidthFor("full"), "100%");
  assert.equal(chatWidthFor("nonsense"), "720px");
});

test("applyDisplay writes the variables and data attributes", () => {
  const documentRef = fakeDocument();
  const applied = applyDisplay(
    { fontSize: "largest", chatWidth: "narrow", compact: true },
    { documentRef }
  );
  assert.deepEqual(applied, {
    fontSize: "largest",
    chatWidth: "narrow",
    compact: true,
    lineSpacing: "default",
    letterSpacing: "default",
  });
  assert.equal(documentRef.variables["--font-scale"], String(fontScaleFor("largest")));
  assert.equal(documentRef.variables["--chat-width"], "560px");
  assert.equal(documentRef.documentElement.dataset.compact, "true");
  assert.equal(documentRef.documentElement.dataset.fontSize, "largest");
  assert.equal(documentRef.documentElement.dataset.chatWidth, "narrow");
});

test("invalid saved values fall back to the defaults", () => {
  assert.deepEqual(normalizeDisplay(null), {
    fontSize: "default",
    chatWidth: "default",
    compact: false,
    lineSpacing: "default",
    letterSpacing: "default",
  });
  assert.deepEqual(normalizeDisplay({ fontSize: "huge", chatWidth: "tiny", compact: 1 }), {
    fontSize: "default",
    chatWidth: "default",
    compact: true,
    lineSpacing: "default",
    letterSpacing: "default",
  });
});

test("reset restores and applies the default display settings", () => {
  const documentRef = fakeDocument();
  applyDisplay({ fontSize: "largest", chatWidth: "full", compact: true }, { documentRef });
  const values = resetDisplay({ documentRef });
  assert.deepEqual(values, resetDisplayValues());
  assert.deepEqual(values, {
    fontSize: "default",
    chatWidth: "default",
    compact: false,
    lineSpacing: "default",
    letterSpacing: "default",
  });
  assert.equal(documentRef.variables["--font-scale"], "1");
  assert.equal(documentRef.variables["--chat-width"], "720px");
  assert.equal(documentRef.documentElement.dataset.compact, "false");
});

test("stepping stops at the first and last choice", () => {
  assert.equal(stepFontSize("small", 1), "default");
  assert.equal(stepFontSize("small", -1), "small");
  assert.equal(stepFontSize("largest", 1), "largest");
  assert.equal(stepFontSize("bogus", 1), "large");
  assert.equal(stepChatWidth("default", 1), "wide");
  assert.equal(stepChatWidth("narrow", -1), "narrow");
  assert.equal(stepChatWidth("full", 1), "full");
});
