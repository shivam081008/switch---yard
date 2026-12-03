/**
 * Compare: one question, two or three models, answers streamed side by side.
 * Each column fails on its own, with a Retry button, and the chosen answer can
 * be appended to the active chat so the conversation continues from it.
 */
import { initLayout } from "./ui/layout.js";
import { onLanguageChange, t } from "./i18n.js";
import {
  ACTIVE_CHAT_KEY,
  createChatStore,
  createId,
  createJsonArea,
  createKeyVault,
  getLocalStorage,
  getSessionStorage,
  loadProviderConfigs,
  loadSettings,
  openChatDatabase,
} from "./storage.js";
import { providerName } from "./providers.js";
import { streamChat } from "./api.js";
import { showToast } from "./ui/toast.js";

const byId = (id) => document.getElementById(id);
const area = createJsonArea(getLocalStorage());
const sessionArea = createJsonArea(getSessionStorage());
let controller = null;
let running = false;

function vault() {
  return createKeyVault({
    local: area,
    session: sessionArea,
    mode: loadSettings(area).keyStorageMode,
  });
}

function configuredModels() {
  const configs = loadProviderConfigs(area);
  return Object.keys(configs || {})
    .filter((id) => configs[id] && configs[id].model)
    .map((id) => ({ id, model: configs[id].model, label: `${providerName(id)} / ${configs[id].model}` }));
}

function alertNode() {
  return byId("compare-alert");
}

function showAlert(text) {
  const node = alertNode();
  if (!node) return;
  node.textContent = text;
  node.hidden = false;
}

function paintChoices() {
  const host = byId("model-choices");
  if (!host) return;
  host.replaceChildren();
  const models = configuredModels();
  // With no configured models the alert above the form already explains what
  // to do; hide the chooser panel instead of leaving an empty bordered box.
  const fieldset = host.closest("fieldset");
  if (fieldset) fieldset.hidden = models.length === 0;
  if (!models.length) {
    showAlert(t("compare.noModels"));
    return;
  }
  models.forEach((entry, index) => {
    const label = document.createElement("label");
    label.className = "model-choice";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = entry.id;
    box.checked = index < 2;
    box.dataset.model = entry.model;
    box.addEventListener("change", () => {
      const checked = host.querySelectorAll("input:checked");
      if (checked.length > 3) {
        box.checked = false;
        showToast(t("compare.threeMax"), { kind: "warn" });
      }
    });
    const text = document.createElement("span");
    text.textContent = entry.label;
    label.append(box, text);
    host.append(label);
  });
}

function columnFor(entry) {
  const column = document.createElement("article");
  column.className = "compare-column";
  column.dataset.provider = entry.id;
  const head = document.createElement("header");
  head.className = "compare-column-head";
  const title = document.createElement("h2");
  title.textContent = providerName(entry.id);
  const model = document.createElement("p");
  model.className = "compare-model";
  model.textContent = entry.model;
  head.append(title, model);
  const status = document.createElement("p");
  status.className = "compare-status";
  status.textContent = t("compare.status.waiting");
  const body = document.createElement("div");
  body.className = "compare-answer";
  const foot = document.createElement("footer");
  foot.className = "compare-foot";
  const meta = document.createElement("span");
  meta.className = "compare-meta";
  const use = document.createElement("button");
  use.className = "btn btn-sm";
  use.type = "button";
  use.textContent = t("compare.use");
  use.disabled = true;
  use.addEventListener("click", () => useAnswer(entry, body.textContent || ""));
  const retry = document.createElement("button");
  retry.className = "btn btn-sm";
  retry.type = "button";
  retry.textContent = t("compare.retry");
  retry.hidden = true;
  retry.addEventListener("click", () => runOne(entry, column));
  foot.append(meta, use, retry);
  column.append(head, status, body, foot);
  column._parts = { status, body, meta, use, retry };
  return column;
}

async function keyFor(providerId) {
  try {
    return await vault().getKey(providerId);
  } catch (error) {
    return "";
  }
}

async function runOne(entry, column) {
  const parts = column._parts;
  const prompt = String(byId("compare-prompt").value || "").trim();
  parts.status.textContent = t("compare.status.running");
  parts.body.textContent = "";
  parts.meta.textContent = "";
  parts.retry.hidden = true;
  parts.use.disabled = true;
  const key = await keyFor(entry.id);
  if (!key) {
    parts.status.textContent = t("compare.status.noKey");
    return;
  }
  const started = performance.now();
  let firstToken = 0;
  let tokens = 0;
  try {
    const usage = await streamChat({
      provider: entry.id,
      model: entry.model,
      messages: [{ role: "user", content: prompt }],
      key,
      signal: controller ? controller.signal : undefined,
      onEvent: (event) => {
        if (event.type === "delta" || event.type === "message") {
          const text = event.data && (event.data.text || event.data.delta);
          if (text) {
            if (!firstToken) firstToken = performance.now() - started;
            parts.body.textContent += text;
          }
        }
        if (event.type === "usage" && event.data) {
          tokens = Number(event.data.completion_tokens || event.data.output_tokens || 0) || tokens;
        }
        if (event.type === "error") {
          parts.status.textContent = (event.data && event.data.message) || t("compare.status.failed");
          parts.retry.hidden = false;
        }
      },
    });
    if (usage) tokens = Number(usage.completion_tokens || usage.output_tokens || 0) || tokens;
    const total = Math.round(performance.now() - started);
    if (parts.body.textContent) {
      parts.status.textContent = t("compare.status.done");
      parts.use.disabled = false;
    }
    parts.meta.textContent = t("compare.meta", {
      latency: Math.round(firstToken || total),
      tokens,
    });
  } catch (error) {
    parts.status.textContent = t("compare.status.failed");
    parts.retry.hidden = false;
  }
}

async function useAnswer(entry, answer) {
  const text = String(answer || "").trim();
  if (!text) return;
  const chatId = area.get(ACTIVE_CHAT_KEY, "");
  if (!chatId) {
    showToast(t("compare.noActiveChat"), { kind: "warn" });
    return;
  }
  try {
    const database = await openChatDatabase();
    const store = createChatStore({ area, database });
    const chat = await store.get(chatId);
    if (!chat) {
      showToast(t("compare.noActiveChat"), { kind: "warn" });
      return;
    }
    const message = {
      id: createId(),
      role: "assistant",
      content: text,
      model: entry.model,
      provider: entry.id,
      createdAt: Date.now(),
    };
    const next = {
      ...chat,
      messages: [...(chat.messages || []), message],
      updatedAt: Date.now(),
    };
    const save = store.save || store.put;
    if (typeof save !== "function") {
      showToast(t("compare.useFailed"), { kind: "warn" });
      return;
    }
    await save.call(store, next);
    showToast(t("compare.used"));
    window.location.assign(`/app/chat/${encodeURIComponent(chatId)}`);
  } catch (error) {
    showToast(t("compare.useFailed"), { kind: "warn" });
  }
}

async function runAll(event) {
  event?.preventDefault();
  if (running) return;
  const prompt = String(byId("compare-prompt").value || "").trim();
  if (!prompt) return;
  const checked = Array.from(document.querySelectorAll("#model-choices input:checked"));
  if (!checked.length) {
    showAlert(t("compare.pickOne"));
    return;
  }
  const host = byId("compare-columns");
  const empty = byId("compare-empty");
  host.replaceChildren();
  if (empty) empty.hidden = true;
  running = true;
  controller = new AbortController();
  const stop = byId("compare-stop");
  const run = byId("compare-run");
  if (stop) stop.hidden = false;
  if (run) run.disabled = true;
  const entries = checked.map((box) => ({ id: box.value, model: box.dataset.model }));
  const columns = entries.map((entry) => {
    const column = columnFor(entry);
    host.append(column);
    return { entry, column };
  });
  await Promise.all(columns.map(({ entry, column }) => runOne(entry, column)));
  running = false;
  controller = null;
  if (stop) stop.hidden = true;
  if (run) run.disabled = false;
}

function start() {
  initLayout({ area });
  paintChoices();
  byId("compare-form")?.addEventListener("submit", runAll);
  byId("compare-stop")?.addEventListener("click", () => {
    if (controller) controller.abort();
  });
  onLanguageChange(() => paintChoices());
  document.getElementById("compare-heading")?.focus();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
