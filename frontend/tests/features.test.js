/**
 * Tests for the 2.2 features: usage sources, the threshold decision, image
 * options, image records and the image provider catalog.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  addQuotaUsage,
  clampThreshold,
  contextUsage,
  evaluateModel,
  headerUsage,
  normalizeQuota,
  planThresholdSwitch,
  quotaUsage,
  quotaWindowEnd,
  rollQuota,
} from "../js/usage.js";
import {
  defaultImageOptions,
  normalizeImageOptions,
  optionsForModel,
  rememberOptions,
  resolveAspectRatio,
  resolveRequestSize,
  supports,
} from "../js/image-options.js";
import {
  buildImageRecord,
  createImageLibrary,
  historyContentForMessage,
  imageAltText,
  imageStorageReport,
  importedImageRecord,
  imagesForChat,
} from "../js/images-store.js";
import { imageModelEntries, rankedImageEntries } from "../js/image-catalog.js";
import { classifyFailure } from "../js/failover.js";
import {
  defaultSettings,
  migrateSettings,
  normalizeSettings,
  parseImport,
} from "../js/storage.js";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lw7lSAAAAABJRU5ErkJggg==";

function entry(providerId, extra = {}) {
  return {
    providerId,
    name: providerId,
    model: `${providerId}-model`,
    keyStored: true,
    status: "ready",
    ...extra,
  };
}

test("threshold is clamped to a whole percent from 1 to 100", () => {
  assert.equal(clampThreshold(0), 1);
  assert.equal(clampThreshold(101), 100);
  assert.equal(clampThreshold(84.6), 85);
  assert.equal(clampThreshold("nope"), 100);
});

test("rate limit headers produce the used percentage and keep the source", () => {
  const usage = headerUsage({ limit: 1000, remaining: 150, unit: "tokens", resetAt: 42 });
  assert.equal(usage.source, "headers");
  assert.equal(usage.percent, 85);
  assert.equal(usage.used, 850);
  assert.equal(usage.resetAt, 42);
  assert.equal(headerUsage({ limit: 0, remaining: 10 }), null);
});

test("a local quota rolls forward and counts only locally", () => {
  const start = new Date(2026, 10, 26, 10, 0, 0).getTime();
  const quota = normalizeQuota(
    { tokenLimit: 1000, period: "day", resetTime: "00:00", usedTokens: 900, periodStart: start },
    { now: start }
  );
  assert.equal(quotaUsage(quota, start).percent, 90);
  const nextDay = new Date(2026, 10, 27, 0, 0, 1).getTime();
  const rolled = rollQuota(quota, nextDay);
  assert.equal(rolled.usedTokens, 0);
  assert.equal(quotaWindowEnd(rolled, rolled.periodStart) > nextDay, true);
  const added = addQuotaUsage(rolled, 250, nextDay);
  assert.equal(quotaUsage(added, nextDay).used, 250);
});

test("the highest available source decides and a missing source stays unknown", () => {
  const report = evaluateModel({
    providerId: "groq",
    header: { limit: 100, remaining: 60, unit: "tokens" },
    quota: { tokenLimit: 1000, usedTokens: 500, period: "day" },
    context: { tokens: 8000, limit: 10000 },
  });
  assert.equal(report.known, true);
  assert.equal(report.source, "context");
  assert.equal(report.percent, 80);
  assert.equal(report.sources.length, 3);

  const unknown = evaluateModel({ providerId: "x", header: null, quota: null, context: null });
  assert.equal(unknown.known, false);
  assert.deepEqual(unknown.sources, []);

  assert.equal(contextUsage({ tokens: 0, limit: 0 }), null);
});

test("threshold 100 keeps the old failure-only behaviour", () => {
  const entries = [entry("a"), entry("b")];
  const plan = planThresholdSwitch({
    activeId: "a",
    entries,
    order: ["a", "b"],
    threshold: 100,
    usages: { a: { known: true, percent: 100 } },
  });
  assert.equal(plan.action, "disabled");
});

test("a threshold switch skips cooling, rejected and above-threshold models", () => {
  const entries = [
    entry("a"),
    entry("b", { status: "cooling" }),
    entry("c", { status: "rejected" }),
    entry("d"),
    entry("e"),
  ];
  const usages = {
    a: { known: true, percent: 90, source: "quota" },
    d: { known: true, percent: 95, source: "quota" },
    e: { known: false, percent: null, source: null },
  };
  const plan = planThresholdSwitch({
    activeId: "a",
    entries,
    order: ["a", "b", "c", "d", "e"],
    threshold: 85,
    usages,
    cooldowns: { b: Date.now() + 60000 },
  });
  assert.equal(plan.action, "switch");
  assert.equal(plan.targetId, "e");
});

test("all models above the threshold keeps the current model", () => {
  const entries = [entry("a"), entry("b")];
  const plan = planThresholdSwitch({
    activeId: "a",
    entries,
    order: ["a", "b"],
    threshold: 50,
    usages: {
      a: { known: true, percent: 70, source: "headers" },
      b: { known: true, percent: 90, source: "quota" },
    },
  });
  assert.equal(plan.action, "all-above");
});

test("one provider or unknown active usage never switches on the threshold", () => {
  assert.equal(
    planThresholdSwitch({
      activeId: "a",
      entries: [entry("a")],
      order: ["a"],
      threshold: 50,
      usages: { a: { known: true, percent: 90 } },
    }).action,
    "single"
  );
  assert.equal(
    planThresholdSwitch({
      activeId: "a",
      entries: [entry("a"), entry("b")],
      order: ["a", "b"],
      threshold: 50,
      usages: { a: { known: false } },
    }).action,
    "stay"
  );
});

test("content policy refusals are request errors and never switch", () => {
  const classified = classifyFailure({ kind: "content_policy", status: 422, message: "declined" });
  assert.equal(classified.kind, "request_error");
  assert.equal(classified.reason, "content policy");
});

test("image options are normalized, remembered per model and gated by support", () => {
  const options = normalizeImageOptions({
    aspectRatio: "16:9",
    size: "1344x768",
    count: 9,
    negativePrompt: "text",
    seed: "123",
    lockSeed: true,
    style: "vivid",
  });
  assert.equal(options.count, 4);
  assert.equal(options.size, "1344x768");
  assert.equal(options.seed, "123");

  const map = rememberOptions({}, "openai", "gpt-image-1", options);
  assert.equal(optionsForModel(map, "openai", "gpt-image-1").aspectRatio, "16:9");
  assert.equal(optionsForModel(map, "openai", "other").count, defaultImageOptions().count);

  const openai = { supports: ["size", "count", "quality", "style"] };
  assert.equal(supports(openai, "negative_prompt"), false);
  assert.equal(resolveRequestSize(options, openai), "1344x768");
  assert.equal(resolveAspectRatio(options, openai), null);
  assert.equal(resolveRequestSize(options, { supports: ["aspect_ratio"] }), null);
});

test("image records keep bytes as a Blob and report storage", async () => {
  const record = buildImageRecord(
    { data: PNG, mime: "image/png", width: 1, height: 1, seed: 7 },
    { chatId: "chat-1", messageId: "m-1", prompt: "a small square", provider: "openai", model: "gpt-image-1" }
  );
  assert.equal(record.blob.type, "image/png");
  assert.equal(record.width, 1);
  assert.equal(record.seed, 7);
  assert.equal(record.deletedAt, null);

  const library = createImageLibrary({ database: null });
  await library.add(record);
  assert.equal((await library.get(record.id)).prompt, "a small square");
  await library.softDelete(record.id);
  assert.equal((await library.list()).length, 0);
  assert.equal((await library.list({ includeDeleted: true })).length, 1);
  await library.restore(record.id);
  assert.equal((await library.list()).length, 1);

  const report = imageStorageReport(await library.list({ includeDeleted: true }), 1024 * 1024);
  assert.equal(report.count, 1);
  assert.equal(report.overLimit, false);
  assert.equal(imagesForChat(await library.list(), "chat-1").length, 1);

  const alt = imageAltText(record, (key, params) => `${key}:${params.prompt}`);
  assert.match(alt, /^image\.alt:a small square/);
});

test("an imported image keeps its id and becomes a Blob record", async () => {
  const record = await importedImageRecord({
    id: "img-imported",
    chatId: "chat-1",
    messageId: "m-1",
    prompt: "a red kite",
    provider: "openai",
    model: "gpt-image-1",
    width: 1,
    height: 1,
    seed: null,
    createdAt: 42,
    mime: "image/png",
    dataUrl: `data:image/png;base64,${PNG}`,
  });
  assert.equal(record.id, "img-imported");
  assert.equal(record.createdAt, 42);
  assert.equal(record.blob.type, "image/png");
  assert.equal(record.blob.size > 0, true);
  assert.equal(record.deletedAt, null);
});

test("text history after an image keeps the prompt and a short note", () => {
  const message = { role: "assistant", content: "", imagePrompt: "a red kite", images: ["i1"] };
  assert.equal(historyContentForMessage(message, "(image generated)"), "a red kite (image generated)");
  assert.equal(
    historyContentForMessage({ role: "user", content: "hello", images: [] }, "(note)"),
    "hello"
  );
});

test("only image providers with a key become entries, in the saved order", () => {
  const settings = normalizeSettings({
    version: 7,
    imageModels: { openai: "gpt-image-1", stability: "core" },
    imageFallbackOrder: ["stability", "openai"],
  });
  const entries = imageModelEntries({
    settings,
    keys: { openai: "k", stability: "k" },
    customApis: [],
  });
  assert.deepEqual(entries.map((item) => item.providerId).sort(), ["openai", "stability"]);
  const ranked = rankedImageEntries(settings, entries);
  assert.deepEqual(ranked.map((item) => item.providerId), ["stability", "openai"]);
  const none = imageModelEntries({ settings, keys: {}, customApis: [] });
  assert.deepEqual(none, []);
});

test("an import with a malformed image is rejected instead of silently dropped", () => {
  const text = JSON.stringify({
    app: "switchyard",
    schemaVersion: 7,
    chats: [],
    settings: {},
    images: [{ id: "bad", data: "data:image/svg+xml;base64,PHN2Zz4=" }],
  });
  assert.throws(() => parseImport(text), /image that is not valid/);
});

test("settings schema 7 migrates quotas, threshold and image fields", () => {
  const migrated = migrateSettings({
    version: 6,
    theme: "dark",
    autoSwitchThresholdPercent: 140,
    providerQuotas: { groq: { tokenLimit: 1000, period: "week", usedTokens: 100 } },
    imageQuotas: { openai: { tokenLimit: 20, period: "day", usedTokens: 2 } },
    imageModels: { openai: "gpt-image-1" },
    imageFallbackOrder: ["openai"],
    imageStorageLimit: 50 * 1024 * 1024,
    imageMaxBytes: 4 * 1024 * 1024,
    customImageBaseUrl: "https://images.example.com/v1",
    embedImageMetadata: true,
    snapshotsIncludeImages: true,
  });
  assert.equal(migrated.version, 7);
  assert.equal(migrated.autoSwitchThresholdPercent, 100);
  assert.equal(migrated.providerQuotas.groq.tokenLimit, 1000);
  assert.equal(migrated.providerQuotas.groq.unit, "tokens");
  assert.equal(migrated.imageQuotas.openai.unit, "images");
  assert.equal(migrated.imageModels.openai, "gpt-image-1");
  assert.deepEqual(migrated.imageFallbackOrder, ["openai"]);
  assert.equal(migrated.imageMaxBytes, 4 * 1024 * 1024);
  assert.equal(migrated.embedImageMetadata, true);
  assert.equal(migrated.snapshotsIncludeImages, true);
  assert.equal(defaultSettings().version, 7);
  assert.equal(defaultSettings().autoSwitchThresholdPercent, 100);
});
