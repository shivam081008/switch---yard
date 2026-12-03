import test from "node:test";
import assert from "node:assert/strict";
import {
  contextLevel,
  contextMeter,
  estimateMessages,
  estimateTokens,
} from "../js/tokens.js";
import { createHistoryRecall, recallEntries, shouldRecall } from "../js/history-recall.js";
import {
  looksHighEntropy,
  removeMatches,
  scanForSecrets,
  scanSummary,
} from "../js/key-scan.js";
import { PASTE_THRESHOLD, summarizePaste, shouldCollapse } from "../js/paste.js";
import { findSlash, isSlashQuery, parseSlash, slashItems } from "../js/slash.js";
import { containsMath, mathSegments, renderMathExpression } from "../js/math.js";
import { csvCell, rowsFromTable, tableToCsv, tableToMarkdown } from "../js/tables.js";

test("token estimate grows with text and treats empty drafts as zero", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("   "), 0);
  const short = estimateTokens("hello there");
  const long = estimateTokens("hello there ".repeat(50));
  assert.ok(short >= 1);
  assert.ok(long > short);
});

test("message estimate adds per message overhead", () => {
  const messages = [
    { role: "user", content: "a".repeat(400) },
    { role: "assistant", content: "b".repeat(400) },
  ];
  assert.ok(estimateMessages(messages) > estimateTokens("a".repeat(800)));
  assert.equal(estimateMessages([]), 0);
});

test("context meter changes state at 70 and 90 percent", () => {
  assert.equal(contextLevel(0), "ok");
  assert.equal(contextLevel(69), "ok");
  assert.equal(contextLevel(70), "high");
  assert.equal(contextLevel(89), "high");
  assert.equal(contextLevel(90), "critical");
  assert.equal(contextLevel(150), "critical");
  const meter = contextMeter({ used: 700, limit: 1000 });
  assert.equal(meter.percent, 70);
  assert.equal(meter.level, "high");
  assert.equal(contextMeter({ used: 5, limit: 0 }).percent, 0);
});

test("history recall walks newest first and restores the draft", () => {
  const messages = [
    { role: "user", content: "first" },
    { role: "assistant", content: "reply" },
    { role: "user", content: "second" },
  ];
  assert.deepEqual(recallEntries(messages), ["second", "first"]);
  const recall = createHistoryRecall({ messages });
  assert.equal(recall.up("my draft"), "second");
  assert.equal(recall.up("my draft"), "first");
  assert.equal(recall.up("my draft"), null);
  assert.equal(recall.down(), "second");
  assert.equal(recall.down(), "my draft");
  assert.equal(recall.isRecalling(), false);
  assert.equal(recall.down(), null);
});

test("recall only takes the key with the caret at the start", () => {
  const base = { key: "ArrowUp", value: "hello", selectionStart: 0, selectionEnd: 0, shiftKey: false, modifiers: false };
  assert.equal(shouldRecall(base), true);
  assert.equal(shouldRecall({ ...base, selectionStart: 3, selectionEnd: 3 }), false);
  assert.equal(shouldRecall({ ...base, selectionStart: 0, selectionEnd: 2 }), false);
  assert.equal(shouldRecall({ ...base, shiftKey: true }), false);
  assert.equal(shouldRecall({ ...base, key: "ArrowDown", selectionStart: 5 }), false);
});

test("key scan finds provider keys and reports types only", () => {
  const key = "sk-" + "a1B2c3D4e5F6g7H8i9J0k1L2";
  const found = scanForSecrets(`here is my key ${key} thanks`);
  assert.equal(found.length, 1);
  assert.equal(found[0].type, "openai");
  assert.equal(found[0].start, 15);
  assert.equal(JSON.stringify(found).includes(key), false);
  const pem = scanForSecrets(["-----BEGIN", "RSA PRIVATE KEY-----"].join(" "));
  assert.equal(pem[0].type, "private-key");
  assert.deepEqual(scanSummary([...found, ...pem]), ["openai", "private-key"]);
});

test("key scan ignores ordinary words, hashes, placeholders and code", () => {
  const ok = [
    "This is a normal sentence with a long word like internationalisation.",
    "commit 3f786850e387550fdab836ed7e6dc881de23001b",
    "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "the_quick_brown_fox_jumps_over_the_lazy_dog",
    "const myLongVariableName = document.getElementById('composer-input');",
    "const encoder = new TextEncoder(); const bytes = encoder.encode(text);",
  ];
  for (const text of ok) assert.deepEqual(scanForSecrets(text), [], text);
  assert.equal(looksHighEntropy("abcdefghijklmnopqrstuvwxyz012345"), false);
  assert.equal(looksHighEntropy("aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF"), true);
});

test("removing matches takes the value out and leaves the rest", () => {
  const key = "gsk_" + "A".repeat(30);
  const found = scanForSecrets(`token ${key} end`);
  const cleaned = removeMatches(`token ${key} end`, found);
  assert.equal(cleaned.includes(key), false);
  assert.match(cleaned, /token/);
  assert.match(cleaned, /end/);
});

test("long paste collapses above the threshold only", () => {
  const short = "a".repeat(PASTE_THRESHOLD);
  assert.equal(shouldCollapse(short), false);
  assert.equal(summarizePaste(short), null);
  const text = `first line\n${"x".repeat(PASTE_THRESHOLD)}`;
  const summary = summarizePaste(text);
  assert.ok(summary);
  assert.equal(summary.length, text.length);
  assert.equal(summary.lines, 2);
  assert.equal(summary.firstLine, "first line");
  assert.equal(summary.text, text);
});

test("slash parsing uses only known commands", () => {
  assert.equal(isSlashQuery("/"), true);
  assert.equal(isSlashQuery("/mod"), true);
  assert.equal(isSlashQuery("/model please"), false);
  assert.equal(isSlashQuery("/model\nmore"), false);
  assert.equal(findSlash("/model"), "model.switch");
  assert.equal(findSlash("/nope"), null);
  assert.equal(parseSlash("/theme dark")?.name, "theme");
  assert.equal(parseSlash("/nope"), null);
  const commands = [
    { id: "model.switch", label: "Switch model" },
    { id: "chat.new", label: "New chat" },
  ];
  assert.deepEqual(slashItems(commands, "mo").map((item) => item.name), ["model"]);
  assert.equal(slashItems(commands, "zzz").length, 0);
});

test("math detection and segments keep malformed input as text", () => {
  assert.equal(containsMath("no math here"), false);
  assert.equal(containsMath("value $x+1$"), true);
  assert.equal(containsMath("block $$x^2$$"), true);
  const parts = mathSegments("a $x$ b $$y$$", (expression) => `<m>${expression}</m>`);
  assert.equal(parts.filter((part) => part.type === "math").length, 2);
  assert.equal(parts.filter((part) => part.type === "text").length, 2);
  const fallback = mathSegments("bad $xx$", () => "");
  assert.equal(fallback.some((part) => part.type === "math"), false);
  assert.equal(fallback.map((part) => part.value).join(""), "bad $xx$");
  const thrower = { renderToString: () => { throw new Error("bad"); } };
  assert.equal(renderMathExpression(thrower, "x"), "");
});

test("CSV quoting and Markdown tables escape the right characters", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell("has,comma"), '"has,comma"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("line\nbreak"), '"line\nbreak"');
  const rows = [["name", "note"], ["a|b", "c,d"]];
  assert.equal(tableToCsv(rows), 'name,note\r\na|b,"c,d"');
  assert.match(tableToMarkdown(rows), /a\\\|b/);
  assert.match(tableToMarkdown(rows), /\| --- \| --- \|/);
  const table = {
    querySelectorAll(selector) {
      if (selector === "tr") {
        return [
          { querySelectorAll: () => [{ textContent: "h1" }, { textContent: "h2" }] },
          { querySelectorAll: () => [{ textContent: "v1" }, { textContent: "v2" }] },
        ];
      }
      return [];
    },
  };
  assert.deepEqual(rowsFromTable(table), [["h1", "h2"], ["v1", "v2"]]);
});
