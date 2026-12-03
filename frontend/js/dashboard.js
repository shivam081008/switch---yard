/**
 * Dashboard: real data from the local stores, with an explicit empty state
 * wherever there is nothing yet. No counters are invented.
 *
 * The page uses the shared layout (header, footer, command palette, theme and
 * language controls) so it looks and behaves like every other page.
 */
import { initLayout } from "./ui/layout.js";
import { formatNumber, formatRelative, onLanguageChange, t, translateDocument } from "./i18n.js";
import {
  createChatStore,
  createJsonArea,
  getLocalStorage,
  loadProviderConfigs,
  loadSettings,
  openChatDatabase,
  saveSettings,
} from "./storage.js";
import { createImageLibrary } from "./images-store.js";
import { providerName } from "./providers.js";
import { showToast } from "./ui/toast.js";
import {
  currentMonthTokens,
  estimateSpend,
  normalizeSpendAlert,
  normalizeUsageRates,
  spendAlertState,
  summarizeUsage,
} from "./usage-history.js";

const byId = (id) => document.getElementById(id);
const area = createJsonArea(getLocalStorage());

function greet() {
  const node = byId("dashboard-greeting");
  if (!node) return;
  node.textContent = t("app.greeting.plain");
}

function checklist({ providers, chats, settings }) {
  const list = byId("checklist");
  const done = byId("checklist-done");
  if (!list) return;
  const items = [
    { key: "key", done: providers.length > 0, href: "/app/settings/keys" },
    { key: "message", done: chats.length > 0, href: "/app/chat" },
    { key: "order", done: (settings.fallbackOrder || []).length > 0, href: "/app/settings/chat" },
  ];
  list.replaceChildren();
  for (const item of items) {
    const row = document.createElement("li");
    row.dataset.done = item.done ? "true" : "false";
    const state = document.createElement("span");
    state.className = "state";
    state.textContent = item.done ? t("app.checklist.doneMark") : t("app.checklist.todoMark");
    const label = document.createElement("span");
    label.textContent = t(`app.checklist.${item.key}`);
    row.append(state, label);
    if (!item.done) {
      const link = document.createElement("a");
      link.href = item.href;
      link.textContent = t("app.checklist.open");
      row.append(link);
    }
    list.append(row);
  }
  const allDone = items.every((item) => item.done);
  list.hidden = allDone;
  if (done) done.hidden = !allDone;
}

function paintProviders(configs, settings) {
  const list = byId("provider-list");
  const empty = byId("providers-empty");
  if (!list) return;
  const ids = Object.keys(configs || {});
  list.replaceChildren();
  if (!ids.length) {
    list.hidden = true;
    if (empty) empty.hidden = false;
    return;
  }
  list.hidden = false;
  if (empty) empty.hidden = true;
  const order = Array.isArray(settings.fallbackOrder) ? settings.fallbackOrder : [];
  for (const id of ids.slice(0, 10)) {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.className = "provider-name";
    name.textContent = providerName(id);
    const badge = document.createElement("span");
    const position = order.indexOf(id);
    badge.className = "badge badge-muted";
    badge.textContent = position >= 0 ? t("app.providers.position", { position: position + 1 }) : t("app.providers.configured");
    const meta = document.createElement("span");
    meta.className = "provider-meta";
    const model = (configs[id] && configs[id].model) || "";
    meta.textContent = model ? model : t("app.providers.noModel");
    row.append(name, badge, meta);
    list.append(row);
  }
}

function paintRecent(chats) {
  const list = byId("recent-list");
  const empty = byId("recent-empty");
  if (!list) return;
  list.replaceChildren();
  if (!chats.length) {
    list.hidden = true;
    if (empty) empty.hidden = false;
    return;
  }
  list.hidden = false;
  if (empty) empty.hidden = true;
  for (const chat of chats.slice(0, 5)) {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = `/app/chat/${encodeURIComponent(chat.id)}`;
    const title = document.createElement("span");
    title.textContent = chat.title || t("chat.untitled");
    const when = document.createElement("span");
    when.className = "recent-time";
    when.textContent = formatRelative(chat.updatedAt);
    link.append(title, when);
    row.append(link);
    list.append(row);
  }
}

async function paintImages() {
  const strip = byId("image-strip");
  const empty = byId("images-empty");
  if (!strip) return;
  let records = [];
  try {
    const database = await openChatDatabase();
    const library = createImageLibrary({ database });
    records = await library.list();
  } catch (error) {
    records = [];
  }
  strip.replaceChildren();
  if (!records.length) {
    strip.hidden = true;
    if (empty) empty.hidden = false;
    return;
  }
  strip.hidden = false;
  if (empty) empty.hidden = true;
  for (const record of records.slice(0, 6)) {
    const image = document.createElement("img");
    image.alt = record.prompt ? String(record.prompt).slice(0, 120) : t("app.images.alt");
    image.loading = "lazy";
    image.decoding = "async";
    if (record.blob instanceof Blob) image.src = URL.createObjectURL(record.blob);
    strip.append(image);
  }
}

function paintThreshold(settings) {
  const node = byId("switch-summary");
  if (!node) return;
  const percent = Number(settings.autoSwitchThresholdPercent) || 100;
  node.textContent = settings.autoSwitch
    ? t("app.switch.on", { percent })
    : t("app.switch.off");
}

function formatUsd(value) {
  return formatNumber(value, { style: "currency", currency: "USD" });
}

function paintUsage(settings, chats) {
  const summaryNode = byId("usage-summary");
  const alertNode = byId("usage-alert");
  const list = byId("usage-list");
  const empty = byId("usage-empty");
  const rowsHost = byId("usage-rates-rows");
  const alertInput = byId("usage-alert-input");
  if (!summaryNode || !list || !rowsHost) return;

  const summary = summarizeUsage(chats);
  const spend = estimateSpend(summary, settings.usageRates);
  const month = currentMonthTokens(summary);
  summaryNode.textContent = t("app.usage.summary", {
    monthTokens: formatNumber(month.promptTokens + month.replyTokens),
    totalTokens: formatNumber(summary.total.promptTokens + summary.total.replyTokens),
    messages: formatNumber(summary.total.messages),
  });

  const alertState = spendAlertState(spend.totalUsd, settings.spendAlertUsd);
  if (alertNode) {
    alertNode.hidden = alertState !== "over";
    if (alertState === "over") {
      alertNode.textContent = t("app.usage.alertOver", {
        spend: formatUsd(spend.totalUsd),
        cap: formatUsd(settings.spendAlertUsd),
      });
    }
  }

  const entries = Object.values(summary.byProvider).sort(
    (a, b) => b.promptTokens + b.replyTokens - (a.promptTokens + a.replyTokens)
  );
  if (empty) empty.hidden = summary.total.messages > 0;
  list.replaceChildren();
  for (const entry of entries) {
    const row = document.createElement("li");
    row.className = "usage-row";
    const name = document.createElement("span");
    name.className = "usage-row-name";
    name.textContent = entry.provider === "unknown" ? t("app.usage.unknown") : providerName(entry.provider);
    const tokens = document.createElement("span");
    tokens.className = "usage-row-tokens";
    tokens.textContent = t("app.usage.tokens", {
      count: formatNumber(entry.promptTokens + entry.replyTokens),
    });
    const meta = document.createElement("span");
    meta.className = "usage-row-meta";
    const priced = spend.byProvider[entry.provider];
    meta.textContent =
      priced && priced.rated
        ? t("app.usage.spend", { spend: formatUsd(priced.spendUsd) })
        : t("app.usage.noRate");
    row.append(name, tokens, meta);
    const replies = document.createElement("span");
    replies.className = "usage-row-meta";
    replies.textContent = t("app.usage.replies", { count: formatNumber(entry.messages) });
    row.append(replies);
    list.append(row);
  }

  const rateIds = [...new Set([...entries.map((entry) => entry.provider), ...Object.keys(settings.usageRates || {})])].sort(
    (a, b) => providerName(a).localeCompare(providerName(b))
  );
  rowsHost.replaceChildren();
  for (const providerId of rateIds) {
    if (providerId === "unknown") continue;
    const rate = (settings.usageRates || {})[providerId] || {};
    const row = document.createElement("div");
    row.className = "usage-rate-row";
    const heading = document.createElement("strong");
    heading.textContent = providerName(providerId);
    const inputField = document.createElement("label");
    inputField.className = "usage-rate-field";
    const inputLabel = document.createElement("span");
    inputLabel.textContent = t("app.usage.inputRate");
    const input = document.createElement("input");
    input.className = "input";
    input.type = "number";
    input.min = "0";
    input.step = "0.01";
    input.inputMode = "decimal";
    input.dataset.provider = providerId;
    input.dataset.kind = "input";
    input.value = rate.inputPerMillion ? String(rate.inputPerMillion) : "";
    inputField.append(inputLabel, input);
    const outputField = document.createElement("label");
    outputField.className = "usage-rate-field";
    const outputLabel = document.createElement("span");
    outputLabel.textContent = t("app.usage.outputRate");
    const output = document.createElement("input");
    output.className = "input";
    output.type = "number";
    output.min = "0";
    output.step = "0.01";
    output.inputMode = "decimal";
    output.dataset.provider = providerId;
    output.dataset.kind = "output";
    output.value = rate.outputPerMillion ? String(rate.outputPerMillion) : "";
    outputField.append(outputLabel, output);
    row.append(heading, inputField, outputField);
    rowsHost.append(row);
  }
  if (alertInput) alertInput.value = settings.spendAlertUsd ? String(settings.spendAlertUsd) : "";
}

function saveUsageRates(event) {
  event.preventDefault();
  const rowsHost = byId("usage-rates-rows");
  const alertInput = byId("usage-alert-input");
  const raw = {};
  if (rowsHost) {
    for (const input of rowsHost.querySelectorAll("input[data-provider]")) {
      const provider = input.dataset.provider;
      const kind = input.dataset.kind;
      if (!raw[provider]) raw[provider] = {};
      raw[provider][kind === "input" ? "inputPerMillion" : "outputPerMillion"] = Number(input.value);
    }
  }
  const settings = loadSettings(area);
  const next = {
    ...settings,
    usageRates: normalizeUsageRates(raw),
    spendAlertUsd: normalizeSpendAlert(alertInput ? alertInput.value : 0),
  };
  saveSettings(area, next);
  window.dispatchEvent(new CustomEvent("switchyard:settings", { detail: { settings: next } }));
  showToast(t("app.usage.saved"));
  refreshAll();
}

function paintNews() {
  const node = byId("whats-new-snippet");
  if (node) node.textContent = t("app.news.snippet");
}

let cachedChats = [];

async function refreshAll() {
  const settings = loadSettings(area);
  const configs = loadProviderConfigs(area);
  greet();
  paintProviders(configs, settings);
  paintRecent(cachedChats);
  paintUsage(settings, cachedChats);
  paintThreshold(settings);
  paintNews();
  checklist({ providers: Object.keys(configs || {}), chats: cachedChats, settings });
  translateDocument();
}

async function start() {
  initLayout({ area });
  document.getElementById("dashboard-heading")?.focus();

  const ratesForm = byId("usage-rates-form");
  if (ratesForm) ratesForm.addEventListener("submit", saveUsageRates);

  try {
    const database = await openChatDatabase();
    const store = createChatStore({ area, database });
    cachedChats = await store.list();
  } catch (error) {
    cachedChats = [];
  }
  await refreshAll();
  await paintImages();
  onLanguageChange(() => refreshAll());
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
