/**
 * Dashboard: real data from the local stores, with an explicit empty state
 * wherever there is nothing yet. No counters are invented.
 *
 * The page uses the shared layout (header, footer, command palette, theme and
 * language controls) so it looks and behaves like every other page.
 */
import { initLayout } from "./ui/layout.js";
import { formatRelative, onLanguageChange, t, translateDocument } from "./i18n.js";
import {
  createChatStore,
  createJsonArea,
  getLocalStorage,
  loadProviderConfigs,
  loadSettings,
  openChatDatabase,
} from "./storage.js";
import { createImageLibrary } from "./images-store.js";
import { providerName } from "./providers.js";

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
  paintThreshold(settings);
  paintNews();
  checklist({ providers: Object.keys(configs || {}), chats: cachedChats, settings });
  translateDocument();
}

async function start() {
  initLayout({ area });
  document.getElementById("dashboard-heading")?.focus();

  try {
    const store = createChatStore({ area });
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
