import test from "node:test";
import assert from "node:assert/strict";

import {
  CONTINUE_INSTRUCTION,
  attachSummary,
  buildContinuation,
  buildRetryMessages,
  buildSummaryMessages,
  contextUsage,
  estimateMessagesTokens,
  estimateTokens,
  handoffNote,
  planHandoff,
} from "../js/handoff.js";

function message(role, content) {
  return { role, content };
}

test("token estimate is four characters per token", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("abcde"), 2);
  assert.equal(estimateMessagesTokens([message("user", "abcd"), message("assistant", "efgh")]), 2);
});

test("a short history fits untouched", () => {
  const messages = [message("user", "hello"), message("assistant", "hi there")];
  const handoff = planHandoff({ messages, contextWindow: 8000 });
  assert.equal(handoff.fits, true);
  assert.equal(handoff.needsSummary, false);
  assert.equal(handoff.trimmedCount, 0);
  assert.deepEqual(handoff.messages, messages);
});

test("the whole history is preserved across a switch", () => {
  const messages = [
    message("user", "first"),
    message("assistant", "answer one"),
    message("user", "second"),
    message("assistant", "answer two"),
  ];
  const handoff = planHandoff({ messages, contextWindow: 100000 });
  assert.deepEqual(
    handoff.messages.map((entry) => entry.content),
    messages.map((entry) => entry.content)
  );
});

test("long histories are trimmed and marked for summary", () => {
  const messages = [];
  for (let index = 0; index < 40; index += 1) {
    messages.push(message(index % 2 === 0 ? "user" : "assistant", `message ${index} `.repeat(200)));
  }
  const handoff = planHandoff({ messages, contextWindow: 4000, maxOutputTokens: 200 });
  assert.equal(handoff.needsSummary, true);
  assert.ok(handoff.trimmedCount > 0);
  assert.equal(handoff.messages.length + handoff.trimmedCount, messages.length);
  assert.equal(handoff.messages.at(-1).content, messages.at(-1).content);
  assert.ok(handoff.estimatedTokens <= handoff.budgetTokens);
});

test("the newest messages are kept even when one is larger than the budget", () => {
  const messages = [
    message("user", "old ".repeat(5000)),
    message("assistant", "also old ".repeat(5000)),
    message("user", "latest question"),
  ];
  const handoff = planHandoff({ messages, contextWindow: 2000 });
  assert.equal(handoff.messages.at(-1).content, "latest question");
  assert.ok(handoff.messages.length >= 1);
});

test("system notes are never sent to a model", () => {
  const messages = [
    message("user", "hello"),
    message("system-note", "Switched from Groq to Mistral"),
    message("assistant", "hi"),
  ];
  const handoff = planHandoff({ messages, contextWindow: 8000 });
  assert.equal(handoff.messages.some((entry) => entry.role === "system-note"), false);
});

test("a system prompt reduces the available budget", () => {
  const messages = [message("user", "hello")];
  const without = planHandoff({ messages, contextWindow: 4000 });
  const withPrompt = planHandoff({
    messages,
    contextWindow: 4000,
    systemPrompt: "word ".repeat(400),
  });
  assert.ok(withPrompt.budgetTokens < without.budgetTokens);
});

test("the budget always leaves room for the answer", () => {
  const handoff = planHandoff({
    messages: [message("user", "hello")],
    contextWindow: 4000,
    maxOutputTokens: 1000,
  });
  assert.ok(handoff.budgetTokens <= 4000 * 0.8 - 1000);
  assert.ok(handoff.budgetTokens >= 256);
});

test("messages to summarize are the oldest ones", () => {
  const messages = [];
  for (let index = 0; index < 20; index += 1) {
    messages.push(message("user", `body ${index} `.repeat(120)));
  }
  const handoff = planHandoff({ messages, contextWindow: 3000 });
  assert.ok(handoff.messagesToSummarize.length > 0);
  assert.equal(handoff.messagesToSummarize[0].content, messages[0].content);
  assert.equal(
    handoff.messagesToSummarize.at(-1).content,
    messages[handoff.messagesToSummarize.length - 1].content
  );
});

test("a summary is attached as a system message before the kept history", () => {
  const handoff = planHandoff({
    messages: [message("user", "hello"), message("assistant", "hi")],
    contextWindow: 8000,
  });
  const withSummary = attachSummary(handoff, "Earlier the user asked about trains.");
  assert.equal(withSummary.messages[0].role, "system");
  assert.match(withSummary.messages[0].content, /Earlier the user asked about trains/);
  assert.equal(withSummary.messages.length, handoff.messages.length + 1);
  assert.equal(withSummary.note, "Earlier the user asked about trains.");
});

test("an empty summary leaves the history alone", () => {
  const handoff = planHandoff({ messages: [message("user", "hello")], contextWindow: 8000 });
  const result = attachSummary(handoff, "   ");
  assert.equal(result.messages.length, handoff.messages.length);
  assert.equal(result.note, "");
});

test("continuation sends the partial answer then asks for the rest", () => {
  const history = [message("user", "tell me a story"), message("assistant", "Once upon a time")];
  const outgoing = buildContinuation(history, "and then the");
  assert.equal(outgoing.at(-2).role, "assistant");
  assert.equal(outgoing.at(-2).content, "and then the");
  assert.equal(outgoing.at(-1).role, "user");
  assert.equal(outgoing.at(-1).content, CONTINUE_INSTRUCTION);
});

test("continuation drops system notes", () => {
  const history = [message("user", "hi"), message("system-note", "Switched"), message("assistant", "part")];
  const outgoing = buildContinuation(history, "part");
  assert.equal(outgoing.some((entry) => entry.role === "system-note"), false);
});

test("retry messages are the history without system notes", () => {
  const history = [message("user", "hi"), message("system-note", "note"), message("assistant", "x")];
  assert.deepEqual(
    buildRetryMessages(history).map((entry) => entry.role),
    ["user", "assistant"]
  );
});

test("summary messages keep roles readable", () => {
  const outgoing = buildSummaryMessages([
    message("user", "hi"),
    message("system-note", "note"),
    message("assistant", "hello"),
  ]);
  assert.deepEqual(outgoing, [
    { role: "user", content: "hi" },
    { role: "user", content: "note" },
    { role: "assistant", content: "hello" },
  ]);
});

test("handoff note mentions the count and the model", () => {
  const note = handoffNote(12, "Mistral", true);
  assert.match(note, /12 oldest messages/);
  assert.match(note, /Mistral/);
  assert.match(note, /summary/);
});

test("context usage stays between zero and one", () => {
  assert.equal(contextUsage(50, 100), 0.5);
  assert.equal(contextUsage(200, 100), 1);
  assert.equal(contextUsage(-5, 100), 0);
  assert.equal(contextUsage(5, 0), 1);
});
