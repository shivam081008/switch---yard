import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyFailure,
  coolingDown,
  failureSummary,
  isUsable,
  planRecovery,
  rankedProviders,
  shouldCoolDown,
  startCooldown,
  switchMessage,
} from "../js/failover.js";

const NOW = 1_700_000_000_000;

function entries(overrides = {}) {
  return [
    { providerId: "groq", name: "Groq", keyStored: true, status: "ready", model: "llama" },
    { providerId: "mistral", name: "Mistral", keyStored: true, status: "ready", model: "small" },
    { providerId: "google", name: "Google Gemini", keyStored: true, status: "ready", model: "flash" },
  ].map((entry) => ({ ...entry, ...(overrides[entry.providerId] || {}) }));
}

const ORDER = ["groq", "mistral", "google"];

function plan(failure, extra = {}) {
  return planRecovery({
    failure,
    activeId: "groq",
    order: ORDER,
    entries: entries(),
    now: NOW,
    autoSwitch: true,
    ...extra,
  });
}

test("a rate limit switches to the next ranked model", () => {
  const result = plan({ kind: "switch", message: "The provider reported a rate limit." });
  assert.equal(result.action, "switch");
  assert.equal(result.nextId, "mistral");
  assert.equal(result.reason, "rate limit reached");
});

test("an exhausted quota switches", () => {
  const result = plan({ kind: "switch", message: "quota used up for this project" });
  assert.equal(result.action, "switch");
  assert.equal(result.nextId, "mistral");
});

test("a 5xx outage switches", () => {
  const result = plan({ kind: "switch", status: 503, message: "The provider is temporarily unavailable." });
  assert.equal(result.action, "switch");
});

test("a timeout switches", () => {
  const result = plan({ kind: "switch", message: "The provider did not answer in time." });
  assert.equal(result.action, "switch");
  assert.equal(result.reason, "request timed out");
});

test("a network error switches", () => {
  const result = plan({ kind: "switch", message: "The provider could not be reached." });
  assert.equal(result.action, "switch");
});

test("a 401 marks the key rejected and moves on", () => {
  const classified = classifyFailure({ kind: "key_rejected", status: 401 });
  assert.equal(classified.kind, "key_rejected");
  const result = plan({ kind: "key_rejected", status: 401 });
  assert.equal(result.action, "switch");
  assert.notEqual(result.nextId, "groq");
});

test("a 403 also counts as a rejected key", () => {
  assert.equal(classifyFailure({ status: 403 }).kind, "key_rejected");
});

test("a request caused 400 does not switch", () => {
  const result = plan({ kind: "request_error", status: 400, message: "content blocked" });
  assert.equal(result.action, "stop");
  assert.equal(result.kind, "request_error");
});

test("a 400 with quota words is treated as a switch", () => {
  const classified = classifyFailure({ status: 400, message: "insufficient credit" });
  assert.equal(classified.kind, "switch");
});

test("cooling providers are skipped", () => {
  const result = plan(
    { kind: "switch", message: "rate limit" },
    { cooldowns: { mistral: NOW + 60_000 } }
  );
  assert.equal(result.action, "switch");
  assert.equal(result.nextId, "google");
});

test("all providers cooling stops with a clear message", () => {
  const result = plan(
    { kind: "switch", message: "rate limit" },
    {
      cooldowns: { mistral: NOW + 60_000, google: NOW + 60_000 },
    }
  );
  assert.equal(result.action, "stop");
  assert.match(result.message, /cooling down/i);
});

test("the user ranking decides the order", () => {
  const result = planRecovery({
    failure: { kind: "switch", message: "rate limit" },
    activeId: "groq",
    order: ["google", "mistral", "groq"],
    entries: entries(),
    now: NOW,
  });
  assert.equal(result.nextId, "google");
});

test("providers without a key are never chosen", () => {
  const result = planRecovery({
    failure: { kind: "switch", message: "rate limit" },
    activeId: "groq",
    order: ORDER,
    entries: entries({ mistral: { keyStored: false, status: "not-configured" } }),
    now: NOW,
  });
  assert.equal(result.action, "switch");
  assert.equal(result.nextId, "google");
});

test("rejected providers are skipped", () => {
  const result = planRecovery({
    failure: { kind: "switch", message: "rate limit" },
    activeId: "groq",
    order: ORDER,
    entries: entries({ mistral: { status: "rejected" } }),
    now: NOW,
  });
  assert.equal(result.nextId, "google");
});

test("with automatic switching off the app asks first", () => {
  const result = plan(
    { kind: "switch", message: "rate limit" },
    { autoSwitch: false }
  );
  assert.equal(result.action, "prompt");
  assert.equal(result.nextId, "mistral");
  assert.match(result.message, /Switch to Mistral/);
});

test("a single configured provider never triggers a switch", () => {
  const result = planRecovery({
    failure: { kind: "switch", message: "rate limit" },
    activeId: "groq",
    order: ORDER,
    entries: [
      { providerId: "groq", name: "Groq", keyStored: true, status: "ready", model: "llama" },
      { providerId: "mistral", name: "Mistral", keyStored: false, status: "not-configured", model: "" },
    ],
    now: NOW,
  });
  assert.equal(result.action, "stop");
  assert.match(result.message, /only model you have configured/);
});

test("when the last provider fails there is nothing left", () => {
  const result = planRecovery({
    failure: { kind: "switch", message: "rate limit" },
    activeId: "google",
    order: ORDER,
    entries: entries(),
    now: NOW,
    cooldowns: { groq: NOW + 10_000, mistral: NOW + 10_000 },
  });
  assert.equal(result.action, "stop");
});

test("cooldown helpers track expiry", () => {
  const cooldowns = startCooldown({}, "groq", 5, NOW);
  assert.equal(cooldowns.groq, NOW + 300_000);
  assert.equal(coolingDown("groq", cooldowns, NOW + 299_999), true);
  assert.equal(coolingDown("groq", cooldowns, NOW + 300_000), false);
  assert.equal(coolingDown("mistral", cooldowns, NOW), false);
});

test("a zero minute cooldown adds nothing", () => {
  assert.deepEqual(startCooldown({}, "groq", 0, NOW), {});
});

test("stream cut off does not start a cooldown", () => {
  assert.equal(shouldCoolDown("switch", "stream stopped early"), false);
  assert.equal(shouldCoolDown("switch", "rate limit reached"), true);
  assert.equal(shouldCoolDown("key_rejected", "key rejected"), false);
});

test("isUsable requires a stored key and no rejection", () => {
  assert.equal(isUsable({ keyStored: true, status: "ready" }), true);
  assert.equal(isUsable({ keyStored: true, status: "cooling" }), true);
  assert.equal(isUsable({ keyStored: false, status: "ready" }), false);
  assert.equal(isUsable({ keyStored: true, status: "rejected" }), false);
  assert.equal(isUsable(null), false);
});

test("rankedProviders keeps unknown entries at the end", () => {
  const list = rankedProviders(["google"], [
    { providerId: "groq" },
    { providerId: "google" },
    { providerId: "mistral" },
  ]);
  assert.deepEqual(
    list.map((entry) => entry.providerId),
    ["google", "groq", "mistral"]
  );
});

test("switch and failure messages name the providers", () => {
  assert.equal(
    switchMessage({ name: "Groq" }, { name: "Mistral" }, "rate limit reached"),
    "Switched from Groq to Mistral: rate limit reached"
  );
  assert.equal(
    failureSummary([
      { provider: "Groq", reason: "rate limit reached" },
      { provider: "Mistral", reason: "provider unavailable" },
    ]),
    "Groq: rate limit reached. Mistral: provider unavailable"
  );
});

test("classification defaults are safe", () => {
  assert.equal(classifyFailure({}).kind, "request_error");
  assert.equal(classifyFailure({ status: 500 }).kind, "switch");
  assert.equal(classifyFailure({ status: 0 }).reason, "network error");
});
