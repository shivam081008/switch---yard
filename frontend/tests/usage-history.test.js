import test from "node:test";
import assert from "node:assert/strict";

import {
  currentMonthTokens,
  estimateSpend,
  normalizeSpendAlert,
  normalizeUsageRates,
  spendAlertState,
  summarizeUsage,
} from "../js/usage-history.js";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

function chat(id, messages, updatedAt = NOW) {
  return { id, title: id, createdAt: NOW - 1000, updatedAt, messages };
}

test("normalizeUsageRates drops invalid entries and caps rates", () => {
  assert.deepEqual(normalizeUsageRates(null), {});
  assert.deepEqual(normalizeUsageRates({ groq: { inputPerMillion: -1, outputPerMillion: "bad" } }), {});
  assert.deepEqual(normalizeUsageRates({ groq: { inputPerMillion: 2.5, outputPerMillion: 5 } }), {
    groq: { inputPerMillion: 2.5, outputPerMillion: 5 },
  });
  const capped = normalizeUsageRates({ groq: { inputPerMillion: 999999, outputPerMillion: 1 } });
  assert.equal(capped.groq.inputPerMillion, 10000);
});

test("normalizeSpendAlert treats zero and negatives as off", () => {
  assert.equal(normalizeSpendAlert(0), 0);
  assert.equal(normalizeSpendAlert(-5), 0);
  assert.equal(normalizeSpendAlert("10"), 10);
  assert.equal(normalizeSpendAlert(999999), 100000);
});

test("summarizeUsage aggregates tokens per provider and per month", () => {
  const chats = [
    chat("c1", [
      { id: "m1", role: "user", content: "hi", createdAt: NOW - 5000 },
      {
        id: "m2",
        role: "assistant",
        content: "hello",
        createdAt: NOW - 4000,
        details: { provider: "groq", model: "llama", promptTokens: 10, replyTokens: 20 },
      },
      {
        id: "m3",
        role: "assistant",
        content: "more",
        createdAt: Date.UTC(2026, 10, 15),
        details: { provider: "groq", model: "llama", promptTokens: 5, replyTokens: 5 },
      },
      { id: "m4", role: "system-note", content: "note", createdAt: NOW - 3000 },
    ]),
    chat("c2", [
      {
        id: "m5",
        role: "assistant",
        content: "openai reply",
        createdAt: NOW - 2000,
        details: { provider: "openai", model: "gpt", promptTokens: 100, replyTokens: 50 },
      },
    ]),
  ];
  const summary = summarizeUsage(chats, { now: NOW });
  assert.equal(summary.total.promptTokens, 115);
  assert.equal(summary.total.replyTokens, 75);
  assert.equal(summary.total.messages, 3);
  assert.equal(summary.total.chats, 2);
  assert.equal(summary.byProvider.groq.messages, 2);
  assert.equal(summary.byProvider.groq.chats, 1);
  assert.equal(summary.byProvider.groq.models.llama, 2);
  assert.equal(summary.months["2026-12"].messages, 2);
  assert.equal(summary.months["2026-11"].messages, 1);
  assert.equal(summary.currentMonth, "2026-12");
  const month = currentMonthTokens(summary);
  assert.equal(month.promptTokens, 110);
});

test("summarizeUsage counts messages without details but no tokens", () => {
  const summary = summarizeUsage([
    chat("c1", [{ id: "m1", role: "assistant", content: "old reply", createdAt: NOW }]),
  ]);
  assert.equal(summary.total.messages, 1);
  assert.equal(summary.total.promptTokens, 0);
  assert.ok(summary.byProvider.unknown);
});

test("estimateSpend only prices providers with a rate", () => {
  const summary = summarizeUsage([
    chat("c1", [
      {
        id: "m1",
        role: "assistant",
        content: "r",
        createdAt: NOW,
        details: { provider: "groq", model: "m", promptTokens: 1_000_000, replyTokens: 1_000_000 },
      },
      {
        id: "m2",
        role: "assistant",
        content: "r",
        createdAt: NOW,
        details: { provider: "openai", model: "m", promptTokens: 1_000_000, replyTokens: 0 },
      },
    ]),
  ]);
  const spend = estimateSpend(summary, { groq: { inputPerMillion: 2, outputPerMillion: 4 } });
  assert.equal(spend.rated, true);
  assert.equal(spend.byProvider.groq.spendUsd, 6);
  assert.equal(spend.byProvider.openai.spendUsd, null);
  assert.equal(spend.totalUsd, 6);
  const unrated = estimateSpend(summary, {});
  assert.equal(unrated.rated, false);
  assert.equal(unrated.totalUsd, null);
});

test("spendAlertState is none without a cap and over at the cap", () => {
  assert.equal(spendAlertState(10, 0), "none");
  assert.equal(spendAlertState(null, 10), "none");
  assert.equal(spendAlertState(9.99, 10), "under");
  assert.equal(spendAlertState(10, 10), "over");
  assert.equal(spendAlertState(25, 10), "over");
});
