import test from "node:test";
import assert from "node:assert/strict";

import {
  CHATS_KEY,
  CUSTOM_APIS_KEY,
  MAX_CUSTOM_APIS,
  ImportError,
  KEYS_KEY,
  PROVIDERS_KEY,
  SESSION_KEYS_KEY,
  SETTINGS_KEY,
  SETTINGS_VERSION,
  THEME_KEY,
  VAULT_KEY,
  adoptLegacyCustomEndpoint,
  chatTitleFromMessage,
  createChatStore,
  createCustomApiId,
  createJsonArea,
  createKeyVault,
  deleteAllData,
  exportAll,
  exportChatAsMarkdown,
  loadCustomApis,
  loadProviderConfigs,
  loadSettings,
  memoryStorage,
  migrateSettings,
  normalizeChat,
  parseImport,
  saveCustomApis,
  saveProviderConfigs,
  saveSettings,
  defaultSettings,
} from "../js/storage.js";

function makeAreas() {
  const local = createJsonArea(memoryStorage());
  const session = createJsonArea(memoryStorage());
  return { local, session };
}

function sampleChat() {
  return normalizeChat({
    id: "chat-1",
    title: "Trains in Japan",
    createdAt: 1000,
    updatedAt: 2000,
    messages: [
      { id: "m1", role: "user", content: "Tell me about trains", createdAt: 1000 },
      {
        id: "m2",
        role: "assistant",
        content: "Sure, here is a short answer.",
        provider: "groq",
        model: "llama-3.3-70b-versatile",
        createdAt: 1500,
      },
      { id: "m3", role: "system-note", content: "Switched from Groq to Mistral", createdAt: 2000 },
    ],
  });
}

test("settings migration moves old versions to the current schema", () => {
  const migrated = migrateSettings({
    version: 1,
    theme: "dark",
    autoSwitch: false,
    fallbackOrder: ["groq", "mistral"],
    keyStorageMode: "session",
  });
  assert.equal(migrated.version, SETTINGS_VERSION);
  assert.equal(migrated.theme, "dark");
  assert.equal(migrated.autoSwitch, false);
  assert.deepEqual(migrated.fallbackOrder, ["groq", "mistral"]);
  assert.equal(migrated.keyStorageMode, "session");
  assert.equal(migrated.globalOptions.temperature, 0.7);
  assert.equal(typeof migrated.globalOptions.systemPrompt, "string");
  assert.deepEqual(migrated.perModelOptions, {});
});

test("junk input becomes valid defaults", () => {
  for (const value of [null, undefined, "text", 42, [], {}]) {
    const settings = migrateSettings(value);
    assert.equal(settings.version, SETTINGS_VERSION);
    assert.equal(settings.autoSwitch, true);
    assert.equal(settings.cooldownMinutes, 5);
    assert.deepEqual(settings.fallbackOrder, []);
  }
});

test("settings values are clamped and de-duplicated", () => {
  const settings = migrateSettings({
    version: 3,
    theme: "neon",
    autoSwitch: "yes",
    cooldownMinutes: 5000,
    fallbackOrder: ["groq", "groq", 5, "", "mistral"],
    keyStorageMode: "elsewhere",
    globalOptions: { temperature: 9, maxTokens: 999999, systemPrompt: "be brief" },
  });
  assert.equal(settings.theme, "system");
  assert.equal(settings.autoSwitch, true);
  assert.equal(settings.cooldownMinutes, 120);
  assert.deepEqual(settings.fallbackOrder, ["groq", "mistral"]);
  assert.equal(settings.keyStorageMode, "local");
  assert.equal(settings.globalOptions.temperature, 2);
  assert.equal(settings.globalOptions.maxTokens, 32000);
});

test("settings round trip through an area", () => {
  const { local } = makeAreas();
  const saved = saveSettings(local, { ...defaultSettings(), cooldownMinutes: 9 });
  const loaded = loadSettings(local);
  assert.equal(loaded.cooldownMinutes, 9);
  assert.equal(saved.version, SETTINGS_VERSION);
});

test("provider configs are cleaned on save and load", () => {
  const { local } = makeAreas();
  saveProviderConfigs(local, {
    groq: { model: "llama", contextWindow: 128000, baseUrl: "" },
    custom: { model: "m", contextWindow: 50, baseUrl: "https://example.com/v1" },
  });
  const loaded = loadProviderConfigs(local);
  assert.equal(loaded.groq.contextWindow, 128000);
  assert.equal(loaded.custom.contextWindow, 1000);
  assert.equal(loaded.custom.baseUrl, "https://example.com/v1");
});

test("local mode keeps keys in local storage only", async () => {
  const { local, session } = makeAreas();
  const vault = createKeyVault({ local, session, mode: "local" });
  await vault.setKey("groq", "gsk_local_value");
  assert.equal(await vault.getKey("groq"), "gsk_local_value");
  assert.match(local.getRaw(KEYS_KEY), /gsk_local_value/);
  assert.equal(session.getRaw(SESSION_KEYS_KEY), null);
});

test("session mode leaves nothing in local storage", async () => {
  const { local, session } = makeAreas();
  const vault = createKeyVault({ local, session, mode: "session" });
  await vault.setKey("groq", "gsk_session_value");
  assert.equal(await vault.getKey("groq"), "gsk_session_value");
  assert.equal(local.getRaw(KEYS_KEY), null);
  assert.equal(local.getRaw(VAULT_KEY), null);
  assert.match(session.getRaw(SESSION_KEYS_KEY), /gsk_session_value/);
});

test("passphrase mode stores only ciphertext and unlocks with the passphrase", async () => {
  const { local, session } = makeAreas();
  const first = createKeyVault({ local, session, mode: "passphrase" });
  await first.unlock("open sesame please");
  await first.setKey("openai", "sk-passphrase-value");

  const stored = local.getRaw(VAULT_KEY);
  assert.ok(stored);
  assert.equal(stored.includes("sk-passphrase-value"), false);
  assert.equal(local.getRaw(KEYS_KEY), null);

  const locked = createKeyVault({ local, session, mode: "passphrase" });
  assert.equal(locked.isLocked(), true);
  await assert.rejects(() => locked.getKeys(), (error) => error.code === "locked");

  await assert.rejects(
    () => locked.unlock("wrong passphrase"),
    (error) => error.code === "bad_passphrase"
  );
  await locked.unlock("open sesame please");
  assert.equal(await locked.getKey("openai"), "sk-passphrase-value");
});

test("switching storage mode moves keys and clears the old location", async () => {
  const { local, session } = makeAreas();
  const vault = createKeyVault({ local, session, mode: "local" });
  await vault.setKey("groq", "gsk_move_me");
  await vault.setMode("session");
  assert.equal(local.getRaw(KEYS_KEY), null);
  assert.match(session.getRaw(SESSION_KEYS_KEY), /gsk_move_me/);
  await vault.setMode("passphrase", "a long passphrase");
  assert.equal(session.getRaw(SESSION_KEYS_KEY), null);
  assert.ok(local.getRaw(VAULT_KEY));
  const restored = createKeyVault({ local, session, mode: "passphrase" });
  await restored.unlock("a long passphrase");
  assert.equal(await restored.getKey("groq"), "gsk_move_me");
});

test("chat store saves, lists, renames and deletes", async () => {
  const { local } = makeAreas();
  const store = createChatStore({ area: local });
  const chat = sampleChat();
  await store.save(chat);
  assert.equal((await store.list()).length, 1);
  assert.equal((await store.get("chat-1")).title, "Trains in Japan");

  await store.save({ ...chat, title: "Renamed", updatedAt: 5000 });
  assert.equal((await store.get("chat-1")).title, "Renamed");

  await store.remove("chat-1");
  assert.equal((await store.get("chat-1")), null);
  assert.deepEqual(await store.list(), []);
});

test("chat store ignores corrupted stored records", async () => {
  const { local } = makeAreas();
  local.set(CHATS_KEY, [{ nonsense: true }, sampleChat()]);
  const store = createChatStore({ area: local });
  const chats = await store.list();
  assert.equal(chats.length, 1);
  assert.equal(chats[0].title, "Trains in Japan");
});

test("export never contains keys", async () => {
  const { local, session } = makeAreas();
  const vault = createKeyVault({ local, session, mode: "local" });
  await vault.setKey("groq", "gsk_export_secret");
  const settings = saveSettings(local, { ...defaultSettings() });
  const payload = exportAll({ chats: [sampleChat()], settings });
  assert.equal(payload.includes("gsk_export_secret"), false);
  assert.equal(payload.includes("apiKey"), false);
  assert.equal(payload.includes("providerKey"), false);
  const parsed = JSON.parse(payload);
  assert.equal(parsed.app, "switchyard");
  assert.equal(parsed.chats.length, 1);
  assert.equal(parsed.chats[0].messages[1].provider, "groq");
  assert.equal("keys" in parsed, false);
});

test("markdown export is readable and free of keys", () => {
  const markdown = exportChatAsMarkdown(sampleChat());
  assert.match(markdown, /^# Trains in Japan/);
  assert.match(markdown, /## You/);
  assert.match(markdown, /groq \/ llama-3.3-70b-versatile/);
  assert.match(markdown, /> Switched from Groq to Mistral/);
  assert.equal(markdown.includes("gsk_"), false);
});

test("a valid export can be imported again", () => {
  const payload = exportAll({ chats: [sampleChat()], settings: defaultSettings() });
  const { chats } = parseImport(payload);
  assert.equal(chats.length, 1);
  assert.equal(chats[0].messages.length, 3);
  assert.equal(chats[0].messages[1].model, "llama-3.3-70b-versatile");
});

test("import rejects malformed and malicious files", () => {
  assert.throws(() => parseImport(""), ImportError);
  assert.throws(() => parseImport("not json"), ImportError);
  assert.throws(() => parseImport("[]"), ImportError);
  assert.throws(() => parseImport(JSON.stringify({ app: "other", chats: [] })), ImportError);
  assert.throws(() => parseImport(JSON.stringify({ chats: "nope" })), ImportError);
  assert.throws(
    () => parseImport(JSON.stringify({ chats: [{ title: "x", messages: [{ role: "root", content: "hi" }] }] })),
    ImportError
  );
  assert.throws(
    () => parseImport(JSON.stringify({ chats: [{ title: "x", messages: [{ role: "user", content: 5 }] }] })),
    ImportError
  );
  assert.throws(
    () => parseImport(JSON.stringify({ chats: [{ title: "x", messages: "no" }] })),
    ImportError
  );
  assert.throws(() => parseImport(JSON.stringify({ chats: [{}] })), ImportError);
});

test("import enforces the size limit", () => {
  const payload = exportAll({ chats: [sampleChat()], settings: defaultSettings() });
  assert.throws(() => parseImport(payload, { maxBytes: 20 }), ImportError);
});

test("import drops unknown fields instead of copying them", () => {
  const payload = JSON.stringify({
    app: "switchyard",
    chats: [
      {
        id: "c1",
        title: "Hello",
        createdAt: 1,
        updatedAt: 2,
        evil: "<script>alert(1)</script>",
        messages: [
          {
            id: "m1",
            role: "user",
            content: "hi",
            createdAt: 1,
            onclick: "alert(1)",
            __proto__: { polluted: true },
          },
        ],
      },
    ],
  });
  const { chats } = parseImport(payload);
  assert.equal("evil" in chats[0], false);
  assert.equal("onclick" in chats[0].messages[0], false);
  assert.equal({}.polluted, undefined);
});

test("chat titles come from the first message and are truncated", () => {
  assert.equal(chatTitleFromMessage("  Hello   world  "), "Hello world");
  assert.equal(chatTitleFromMessage(""), "New chat");
  const title = chatTitleFromMessage("a".repeat(200));
  assert.ok(title.length <= 63);
  assert.match(title, /\.\.\.$/);
});

test("chats remember pin and archive state", () => {
  const chat = normalizeChat({ id: "c1", title: "Pinned", pinned: true, archived: true, messages: [] });
  assert.equal(chat.pinned, true);
  assert.equal(chat.archived, true);
  const plain = normalizeChat({ id: "c2", title: "Plain", messages: [] });
  assert.equal(plain.pinned, false);
  assert.equal(plain.archived, false);
  assert.equal(typeof plain.pinned, "boolean");
  assert.equal(typeof plain.archived, "boolean");
});

test("custom APIs are validated, de-duplicated and capped", () => {
  const { local } = makeAreas();
  const id = createCustomApiId();
  assert.ok(id.startsWith("custom:"));
  const saved = saveCustomApis(local, [
    { id, name: "  Home gateway  ", baseUrl: "https://gw.example.com/v1", model: "m", contextWindow: 10 },
    { id, name: "Duplicate id", baseUrl: "https://dup.example.com/v1" },
    { name: "No url" },
    { baseUrl: "https://nameless.example.com/v1" },
    "nope",
  ]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, "Home gateway");
  assert.equal(saved[0].contextWindow, 1000);
  assert.equal(loadCustomApis(local).length, 1);

  const many = Array.from({ length: MAX_CUSTOM_APIS + 5 }, (_, i) => ({
    id: `custom:${i}`,
    name: `API ${i}`,
    baseUrl: `https://api${i}.example.com/v1`,
  }));
  assert.equal(saveCustomApis(local, many).length, MAX_CUSTOM_APIS);
  assert.equal(local.get(CUSTOM_APIS_KEY).length, MAX_CUSTOM_APIS);
});

test("an old single custom endpoint becomes a custom API entry", () => {
  const { local } = makeAreas();
  const adopted = adoptLegacyCustomEndpoint(local, {
    custom: { model: "gpt-4o-mini", contextWindow: 64000, baseUrl: "https://old.example.com/v1" },
  });
  assert.equal(adopted.length, 1);
  assert.equal(adopted[0].id, "custom");
  assert.equal(adopted[0].baseUrl, "https://old.example.com/v1");
  assert.equal(adopted[0].contextWindow, 64000);

  saveCustomApis(local, [{ id: "custom:kept", name: "Kept", baseUrl: "https://kept.example.com/v1" }]);
  const again = adoptLegacyCustomEndpoint(local, {
    custom: { baseUrl: "https://old.example.com/v1" },
  });
  assert.equal(again.length, 1);
  assert.equal(again[0].id, "custom:kept");
});

test("delete all data clears every stored value", async () => {
  const { local, session } = makeAreas();
  const vault = createKeyVault({ local, session, mode: "local" });
  await vault.setKey("groq", "gsk_delete_me");
  saveSettings(local, defaultSettings());
  local.set(THEME_KEY, "dark");
  local.set(CHATS_KEY, [sampleChat()]);
  local.set(PROVIDERS_KEY, { groq: { model: "llama" } });
  local.set(SETTINGS_KEY, defaultSettings());

  await deleteAllData({ local, session, database: null, vault });

  for (const key of [KEYS_KEY, SETTINGS_KEY, CHATS_KEY, PROVIDERS_KEY, THEME_KEY, VAULT_KEY]) {
    assert.equal(local.getRaw(key), null, `${key} should be removed`);
  }
  assert.equal(local.getRaw(SESSION_KEYS_KEY), null);
  assert.deepEqual(await vault.getKeys(), {});
});

test("migration from schema 3 adds language, display and walkthrough fields", () => {
  const migrated = migrateSettings({
    version: 3,
    theme: "dark",
    autoSwitch: false,
    cooldownMinutes: 12,
    fallbackOrder: ["groq", "mistral"],
    keyStorageMode: "session",
    globalOptions: { temperature: 1.2, maxTokens: 2048, systemPrompt: "be brief" },
    perModelOptions: { groq: { temperature: 0.2, maxTokens: 512, systemPrompt: "" } },
  });
  assert.equal(SETTINGS_VERSION, 7);
  assert.equal(migrated.version, 7);
  assert.equal(migrated.language, "auto");
  assert.equal(migrated.fontSize, "default");
  assert.equal(migrated.chatWidth, "default");
  assert.equal(migrated.compact, false);
  assert.equal(migrated.walkthroughDone, false);
  assert.equal(migrated.theme, "dark");
  assert.equal(migrated.autoSwitch, false);
  assert.equal(migrated.cooldownMinutes, 12);
  assert.deepEqual(migrated.fallbackOrder, ["groq", "mistral"]);
  assert.equal(migrated.globalOptions.temperature, 1.2);
  assert.equal(migrated.perModelOptions.groq.temperature, 0.2);
});

test("language and display settings are validated on load", () => {
  const junk = migrateSettings({
    version: 4,
    language: "klingon",
    fontSize: "huge",
    chatWidth: "tiny",
    compact: "yes",
    walkthroughDone: "yes",
  });
  assert.equal(junk.language, "auto");
  assert.equal(junk.fontSize, "default");
  assert.equal(junk.chatWidth, "default");
  assert.equal(junk.compact, false);
  assert.equal(junk.walkthroughDone, false);

  const kept = migrateSettings({
    version: 4,
    language: "hi",
    fontSize: "largest",
    chatWidth: "full",
    compact: true,
    walkthroughDone: true,
  });
  assert.equal(kept.language, "hi");
  assert.equal(kept.fontSize, "largest");
  assert.equal(kept.chatWidth, "full");
  assert.equal(kept.compact, true);
  assert.equal(kept.walkthroughDone, true);
});

test("an imported settings block restores language and display choices", () => {
  const payload = exportAll({
    chats: [sampleChat()],
    settings: {
      ...defaultSettings(),
      language: "de",
      fontSize: "large",
      chatWidth: "wide",
      compact: true,
    },
  });
  const { settings } = parseImport(payload);
  assert.equal(settings.language, "de");
  assert.equal(settings.fontSize, "large");
  assert.equal(settings.chatWidth, "wide");
  assert.equal(settings.compact, true);

  const odd = parseImport(
    JSON.stringify({ app: "switchyard", chats: [], settings: { language: "xx", fontSize: "xx" } })
  );
  assert.equal(odd.settings.language, "auto");
  assert.equal(odd.settings.fontSize, "default");
});
