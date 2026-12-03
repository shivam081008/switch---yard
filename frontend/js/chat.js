/**
 * Chat page controller: streaming, stopping, automatic and manual switching,
 * context trimming and per-message actions.
 */
import { initLayout } from "./ui/layout.js";
import { clear, copyToClipboard, el, formatRelative, formatTime, qs, setText } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { confirmAction, promptText } from "./ui/dialog.js";
import { icon } from "./ui/icons.js";
import { openMenu } from "./ui/menu.js";
import {
  getProvider,
  providerCatalog,
  providerName,
  setCustomApis,
  statusLabel,
} from "./providers.js";
import { loadMarkdownRenderer } from "./markdown.js";
import * as api from "./api.js";
import {
  ACTIVE_CHAT_KEY,
  ACTIVE_MODEL_KEY,
  adoptLegacyCustomEndpoint,
  CHAT_ROLES,
  chatTitleFromMessage,
  createChatStore,
  createId,
  createJsonArea,
  createKeyVault,
  getLocalStorage,
  getSessionStorage,
  loadCooldowns,
  loadKeyMetaList,
  loadProviderConfigs,
  loadRejected,
  loadSettings,
  openChatDatabase,
  saveCooldowns,
  saveKeyMetaList,
  saveSettings,
  saveRejected,
  SETTINGS_KEY,
} from "./storage.js";
import {
  classifyFailure,
  coolingDown,
  failureSummary,
  planRecovery,
  providerLabel,
  shouldCoolDown,
  startCooldown,
  switchMessage,
} from "./failover.js";
import {
  CONTINUE_INSTRUCTION,
  attachSummary,
  buildSummaryMessages,
  handoffNote,
  planHandoff,
} from "./handoff.js";
import { readStoredTheme, setTheme } from "./theme.js";
import { applyReplyLanguage, onLanguageChange, t } from "./i18n.js";
import {
  DraftConverter,
  EnhanceFailure,
  canConvert,
  convertDraft,
  prefersReducedMotion,
} from "./enhance.js";

import { createChatUI } from "./chat-ui.js";
import { createImageChat } from "./image-chat.js";
import { createUsageReadout } from "./usage-readout.js";
import {
  addQuotaUsage,
  contextUsage,
  evaluateModel,
  headerUsage,
  manualOverrideApplies,
  planThresholdSwitch,
} from "./usage.js";
import { estimateMessages, estimateTokens } from "./tokens.js";
import { promptThreshold } from "./auto-switch-threshold.js";
import { exportImageRecords } from "./images-store.js";
import { addVersion, editUserMessage, selectVersion as selectMessageVersion } from "./branches.js";
import { UNDO_WINDOW_MS } from "./trash.js";
import { applyAccent, applyDyslexiaFont } from "./appearance.js";
import { computeVirtualWindow } from "./scroll.js";
import { estimateHeights, scrollForMessage, shouldVirtualize } from "./virtual.js";
import { createComposerExtras } from "./composer.js";
import { openPromptsPicker } from "./prompts-picker.js";
import { decorateTables, detailsPanel, timestampNode, attachSelectionQuote } from "./message-extras.js";
import { bucketForMessage } from "./datetime.js";
import { containsMath, loadKatex, renderMathInElement } from "./math.js";
import { buildDetails } from "./details.js";
import { createTabSync, resolveChatConflict, conflictedCopy, bumpChatVersion, TAB_EVENT, withChatLock } from "./multitab.js";
import { openSnapshotStore, takeSnapshot } from "./snapshots.js";
import { markKeyUsed } from "./keymeta.js";
import { installFavicon } from "./favicon-state.js";
import { alertIfAllowed } from "./notify.js";
import { isSlashQuery } from "./slash.js";
import { chatsToHtml, chatToText, exportFilename } from "./exports.js";
import { partitionChats, showRecovery } from "./recovery-ui.js";
import { showChatHint } from "./hint-ui.js";
import { normalizeChat, CHATS_KEY } from "./storage.js";
import { groupChats } from "./sidebar.js";
import { setupSidebar } from "./sidebar-ui.js";
import { moveIndex, edgeIndex, typeAheadIndex, typeAheadAdd } from "./listnav.js";

const MAX_KEYLESS_ATTEMPTS = 8;
const THEME_CHOICES = ["light", "dark", "contrast", "system"];

/** The theme key is the source of truth, settings.theme is the stored copy. */
export function resolveStoredTheme(area, fallback) {
  const stored = readStoredTheme(area);
  if (THEME_CHOICES.includes(stored)) return stored;
  return THEME_CHOICES.includes(fallback) ? fallback : "system";
}

class StreamFailure extends Error {
  constructor(data) {
    super(data && data.message ? data.message : "The provider call failed.");
    this.name = "StreamFailure";
    this.kind = data && data.kind ? data.kind : "switch";
    this.retryAfterSeconds = data && data.retry_after_seconds;
  }
}

const state = {
  area: null,
  sessionArea: null,
  vault: null,
  store: null,
  database: null,
  settings: null,
  configs: {},
  chats: [],
  chat: null,
  entries: [],
  activeId: null,
  cooldowns: {},
  rejected: [],
  renderer: null,
  streaming: null,
  lastFailure: null,
  search: "",
  showArchived: false,
  convertBusy: false,
  convertController: null,
  converter: null,
  chatUI: null,
  virtualBusy: false,
  composer: null,
  tabs: null,
  snapshots: null,
  favicon: null,
  image: null,
  usageReadout: null,
  headerUsage: {},
  thresholdNotice: "",
};

function area() {
  return state.area;
}

function providerConfig(providerId) {
  return state.configs[providerId] || {};
}

function statusFor(providerId, keyStored) {
  if (!keyStored) return "not-configured";
  if (state.rejected.includes(providerId)) return "rejected";
  if (coolingDown(providerId, state.cooldowns)) return "cooling";
  return "ready";
}

function buildEntries(keys) {
  return providerCatalog().map((provider) => {
    const config = providerConfig(provider.id);
    const keyStored = Boolean(keys[provider.id]);
    return {
      providerId: provider.id,
      name: provider.name,
      model: config.model || provider.model || provider.defaultModels[0] || "",
      contextWindow: config.contextWindow || provider.contextWindow,
      baseUrl: config.baseUrl || provider.baseUrl || "",
      keyStored,
      status: statusFor(provider.id, keyStored),
    };
  });
}

function usableEntries() {
  return state.entries.filter((entry) => entry.keyStored && entry.status !== "rejected");
}

function entryById(providerId) {
  return state.entries.find((entry) => entry.providerId === providerId) || null;
}

function activeEntry() {
  const entry = state.activeId ? entryById(state.activeId) : null;
  if (entry && entry.keyStored) return entry;
  return usableEntries()[0] || null;
}

function currentEntry() {
  if (state.image && state.image.isImage()) return state.image.activeEntry();
  return activeEntry();
}

function modelOptionsFor(providerId) {
  const global = state.settings.globalOptions;
  const override = state.settings.perModelOptions[providerId] || {};
  return {
    temperature: Number.isFinite(override.temperature) ? override.temperature : global.temperature,
    maxTokens: Number.isFinite(override.maxTokens) ? override.maxTokens : global.maxTokens,
    systemPrompt:
      typeof override.systemPrompt === "string" && override.systemPrompt
        ? override.systemPrompt
        : global.systemPrompt,
  };
}

function redact(text) {
  return String(text || "")
    .replace(/sk-[A-Za-z0-9_-]{6,}/g, "[redacted]")
    .replace(/gsk_[A-Za-z0-9]{6,}/g, "[redacted]")
    .replace(/AIza[0-9A-Za-z_-]{6,}/g, "[redacted]")
    .replace(/xai-[A-Za-z0-9]{6,}/g, "[redacted]")
    .replace(/csk-[A-Za-z0-9]{6,}/g, "[redacted]");
}

function failureText(providerId, classified) {
  const label = providerName(providerId);
  if (classified.kind === "key_rejected") {
    return t("chat.failure.keyRejected", { provider: label });
  }
  if (classified.kind === "request_error") {
    return t("chat.failure.requestError", { provider: label, reason: classified.reason });
  }
  return t("chat.failure.network", { provider: label, reason: classified.reason });
}

function touch(chat) {
  chat.updatedAt = Date.now();
}

async function persistChat({ broadcast = true } = {}) {
  if (!state.chat) return;
  try {
    await withChatLock(async () => {
      await state.store.save(state.chat);
    });
    state.chats = await state.store.list();
    renderSidebar();
    if (broadcast && state.tabs) state.tabs.post(TAB_EVENT.chat, { id: state.chat.id });
    if (state.snapshots) {
      takeSnapshotNow({ force: false });
    }
  } catch (error) {
    showToast(t("chat.toast.saveFailed"), { kind: "warn" });
  }
}

function takeSnapshotNow({ force = false } = {}) {
  if (!state.snapshots) return;
  if (!state.settings.snapshotsIncludeImages || !state.image) {
    takeSnapshot(state.snapshots, state.chats, { force }).catch(() => {});
    return;
  }
  state.image
    .collectAllImages()
    .then((records) => exportImageRecords(records))
    .then((images) => takeSnapshot(state.snapshots, state.chats, { force, images }))
    .catch(() => {});
}

function scrollLogToBottom() {
  const log = qs("#chat-log");
  if (log) log.scrollTop = log.scrollHeight;
}

function renderModelButton() {
  const imageMode = state.image && state.image.isImage();
  const entry = imageMode ? state.image.activeEntry() : activeEntry();
  const providerNode = qs("#active-model-provider");
  const nameNode = qs("#active-model-name");
  const dot = qs("#active-model-dot");
  const statusNode = qs("#active-model-status");
  const button = qs("#model-picker-button");
  if (imageMode && entry) {
    setText(providerNode, entry.name);
    setText(nameNode, entry.model || t("chat.toolbar.model.noName"));
    if (dot) dot.dataset.status = entry.status === "rejected" ? "rejected" : "ready";
    setText(statusNode, statusLabel(entry.status === "rejected" ? "rejected" : "ready"));
    if (button) button.title = t("image.modelTitle");
    refreshUsageReadout();
    return;
  }
  if (!entry) {
    setText(providerNode, "");
    setText(nameNode, t("chat.toolbar.model.none"));
    if (dot) dot.dataset.status = "not-configured";
    setText(statusNode, statusLabel("not-configured"));
    if (button) button.title = t("chat.toolbar.model.choose");
    refreshUsageReadout();
    return;
  }
  setText(providerNode, entry.name);
  setText(nameNode, entry.model || t("chat.toolbar.model.noName"));
  if (dot) dot.dataset.status = entry.status;
  setText(statusNode, statusLabel(entry.status));
  if (button) button.title = t("chat.toolbar.model.title", { status: statusLabel(entry.status) });
  refreshUsageReadout();
}

function refreshUsageReadout() {
  const readout = state.usageReadout;
  if (!readout) return;
  if (state.image && state.image.isImage()) {
    readout.update(state.image.usageReport());
    readout.setManual(Boolean(state.chat && state.chat.manualOverride), resumeAutomatic);
    return;
  }
  const entry = activeEntry();
  if (!entry) {
    readout.update(null);
    return;
  }
  const input = qs("#composer-input");
  const tokens = state.chat
    ? estimateMessages(state.chat.messages) + estimateTokens(input ? input.value : "")
    : 0;
  const report = evaluateModel({
    providerId: entry.providerId,
    header: state.headerUsage[entry.providerId] || null,
    quota: state.settings.providerQuotas[entry.providerId] || null,
    context: { tokens, limit: entry.contextWindow },
  });
  readout.update(report);
  readout.setManual(Boolean(state.chat && state.chat.manualOverride), resumeAutomatic);
}

function recordTokens(providerId, amount) {
  const used = Number(amount);
  if (!providerId || !Number.isFinite(used) || used <= 0) return;
  const quota = state.settings.providerQuotas[providerId];
  if (!quota || !quota.tokenLimit) return;
  const next = { ...state.settings };
  next.providerQuotas = {
    ...next.providerQuotas,
    [providerId]: addQuotaUsage(quota, used, Date.now()),
  };
  state.settings = saveSettings(state.area, next);
  refreshUsageReadout();
}

function recordHeaderUsage(providerId, window) {
  if (!providerId || !window) return;
  state.headerUsage[providerId] = window;
  if (state.image) state.image.recordHeaderUsage(providerId, window);
  refreshUsageReadout();
}

function usageForEntry(entry, activeProviderId) {
  const tokens =
    entry.providerId === activeProviderId && state.chat
      ? estimateMessages(state.chat.messages)
      : 0;
  return evaluateModel({
    providerId: entry.providerId,
    header: state.headerUsage[entry.providerId] || null,
    quota: state.settings.providerQuotas[entry.providerId] || null,
    context: entry.providerId === activeProviderId ? { tokens, limit: entry.contextWindow } : null,
  });
}

function maybeThresholdSwitch(activeProviderId) {
  const chat = state.chat;
  if (!chat || !activeProviderId) return null;
  if (manualOverrideApplies(chat)) return null;
  const usages = {};
  for (const item of state.entries) {
    usages[item.providerId] = usageForEntry(item, activeProviderId);
  }
  const plan = planThresholdSwitch({
    activeId: activeProviderId,
    order: state.settings.fallbackOrder,
    entries: state.entries,
    usages,
    threshold: state.settings.autoSwitchThresholdPercent,
    cooldowns: state.cooldowns,
  });
  if (plan.action === "switch" && plan.targetId) {
    const percent = Math.round(plan.percent);
    insertNote(
      chat,
      t("autoSwitch.switched", {
        from: providerName(plan.activeId),
        to: providerName(plan.targetId),
        percent,
      })
    );
    state.activeId = plan.targetId;
    area().set(ACTIVE_MODEL_KEY, plan.targetId);
    touch(chat);
    persistChat();
    renderModelButton();
    refreshUsageReadout();
    return plan;
  }
  if (plan.action === "all-above" && state.thresholdNotice !== chat.id) {
    state.thresholdNotice = chat.id;
    showToast(
      t("autoSwitch.allAbove", { percent: state.settings.autoSwitchThresholdPercent }),
      { kind: "warn", timeout: 9000 }
    );
  }
  return plan;
}

async function resumeAutomatic() {
  if (!state.chat) return;
  state.chat.manualOverride = false;
  touch(state.chat);
  await persistChat();
  refreshUsageReadout();
  renderEmptyState();
  showToast(t("usage.resumed"));
}

function renderAutoSwitch() {
  const button = qs("#auto-switch-toggle");
  if (!button) return;
  const on = state.settings.autoSwitch;
  button.setAttribute("aria-checked", String(on));
  button.setAttribute(
    "aria-label",
    t(on ? "chat.autoswitch.on" : "chat.autoswitch.off")
  );
  button.title = t(on ? "chat.autoswitch.titleOn" : "chat.autoswitch.titleOff");
}

function archivedCount() {
  return state.chats.filter((chat) => chat.archived).length;
}

function renderArchivedToggle() {
  const button = qs("#archived-toggle");
  if (!button) return;
  const count = archivedCount();
  button.hidden = count === 0 && !state.showArchived;
  button.setAttribute("aria-pressed", String(state.showArchived));
  setText(
    button,
    state.showArchived
      ? t("chat.archived.hide")
      : count > 0
        ? t("chat.archived.showCount", { count })
        : t("chat.archived.show")
  );
}

async function patchChat(chat, patch) {
  Object.assign(chat, patch);
  try {
    await state.store.save(chat);
  } catch (error) {
    showToast(t("chat.toast.patchFailed"), { kind: "warn" });
    return;
  }
  state.chats = await state.store.list();
  renderSidebar();
}

async function renameChat(chat) {
  const next = await promptText({
    title: t("chat.rename.title"),
    label: t("chat.rename.label"),
    value: chat.title,
    confirmLabel: t("chat.rename.confirm"),
    maxLength: 200,
  });
  if (!next || !next.trim()) return;
  await patchChat(chat, { title: next.trim().slice(0, 200) });
  if (state.chat && state.chat.id === chat.id) {
    document.title = t("app.title.chatNamed", { title: chat.title });
  }
  showToast(t("chat.toast.renamed"));
}

async function togglePin(chat) {
  await patchChat(chat, { pinned: !chat.pinned });
  showToast(t(chat.pinned ? "chat.toast.pinned" : "chat.toast.unpinned"));
}

async function toggleArchive(chat) {
  const archived = !chat.archived;
  await patchChat(chat, { archived });
  if (archived && state.chat && state.chat.id === chat.id && !state.streaming) {
    newChat();
  }
  showToast(archived ? t("chat.toast.archived") : t("chat.toast.restored"));
}

async function deleteChat(chat) {
  const confirmed = await confirmAction({
    title: t("chat.delete.title"),
    message: t("chat.delete.message", { title: chat.title }),
    confirmLabel: t("chat.delete.confirm"),
    danger: true,
  });
  if (!confirmed) return;
  const removedChat = JSON.parse(JSON.stringify(chat));
  if (state.image) await state.image.deleteChatImages(chat.id);
  await state.store.remove(chat.id);
  state.chats = await state.store.list();
  if (state.chat && state.chat.id === chat.id) {
    state.chat = null;
    state.lastFailure = null;
    const url = new URL(window.location.href);
    url.searchParams.delete("chat");
    url.searchParams.set("new", "1");
    window.history.replaceState({}, "", url);
    renderMessages();
  }
  renderSidebar();
  if (state.chatUI) {
    const trashEntry = state.chatUI.trashStore.add({
      kind: "chat",
      id: chat.id,
      title: chat.title,
      payload: removedChat,
    });
    showToast(t("chat.toast.deleted"), {
      kind: "info",
      timeout: UNDO_WINDOW_MS,
      action: {
        label: t("common.undo"),
        onSelect: async () => {
          await state.store.save(removedChat);
          if (state.image) await state.image.restoreChatImages(removedChat.id);
          state.chatUI.trashStore.drop(trashEntry.trashId);
          state.chats = await state.store.list();
          renderSidebar();
          showToast(t("chat.toast.restored"));
        },
      },
    });
    return;
  }
  showToast(t("chat.toast.deleted"));
}

function quoteIntoComposer(text) {
  const input = qs("#composer-input");
  if (!input) return;
  const quoted = String(text || "")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  input.value = input.value.trim() ? `${input.value.trim()}\n\n${quoted}\n` : `${quoted}\n`;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
}

async function deleteMessage(chat, message) {
  if (!chat || !state.chatUI) return;
  const index = chat.messages.findIndex((entry) => entry.id === message.id);
  if (index === -1) return;
  const removed = chat.messages[index];
  chat.messages.splice(index, 1);
  touch(chat);
  await persistChat();
  renderMessages();
  const trashEntry = state.chatUI.trashStore.add({
    kind: "message",
    id: removed.id,
    title: chat.title,
    payload: { chatId: chat.id, index, message: removed },
  });
  showToast(t("message.deleted"), {
    kind: "info",
    timeout: UNDO_WINDOW_MS,
    action: {
      label: t("common.undo"),
      onSelect: async () => {
        const target = await state.store.get(chat.id);
        if (!target) return;
        target.messages.splice(Math.min(index, target.messages.length), 0, removed);
        await state.store.save(target);
        state.chatUI.trashStore.drop(trashEntry.trashId);
        if (state.chat && state.chat.id === chat.id) {
          state.chat = target;
          renderMessages();
        }
        showToast(t("chat.toast.restored"));
      },
    },
  });
}

async function editMessage(message) {
  const chat = state.chat;
  if (!chat || state.streaming) return;
  const next = await promptText({
    title: t("message.editTitle"),
    label: t("message.editLabel"),
    value: message.content,
    confirmLabel: t("message.editConfirm"),
    maxLength: 32000,
  });
  if (!next || !next.trim() || next === message.content) return;
  addVersion(message, { content: next.trim() });
  const head = editUserMessage(chat, message.id, next.trim());
  if (!head) return;
  touch(chat);
  await persistChat();
  renderMessages();
  const entry = activeEntry();
  if (entry) await runTurn(entry);
}

async function regenerate(message) {
  if (!state.chat || state.streaming) return;
  const chat = state.chat;
  const index = chat.messages.findIndex((item) => item.id === message.id);
  if (index === -1) return;
  const entry = activeEntry();
  if (!entry) return;
  chat.messages = chat.messages.slice(0, index);
  touch(chat);
  await persistChat();
  renderMessages();
  await runTurn(entry);
}

async function pickVersion(message, direction) {
  if (!state.chat) return;
  if (!selectMessageVersion(message, message.versionIndex + direction)) return;
  touch(state.chat);
  await persistChat();
  renderMessages();
}

function switchToChat(chat) {
  if (state.streaming) {
    showToast(t("chat.toast.stopFirst"), { kind: "warn" });
    return;
  }
  if (state.chat && state.chat.id === chat.id) return;
  state.chat = chat;
  state.lastFailure = null;
  state.thresholdNotice = "";
  resetEnhance();
  if (state.image) state.image.reset();
  area().set(ACTIVE_CHAT_KEY, chat.id);
  document.title = t("app.title.chatNamed", { title: chat.title });
  const url = new URL(window.location.href);
  url.searchParams.set("chat", chat.id);
  url.searchParams.delete("new");
  window.history.replaceState({}, "", url);
  renderMessages();
  renderSidebar();
  renderModelButton();
  refreshUsageReadout();
  const input = qs("#composer-input");
  if (input) input.focus();
}

function chatListItem(chat) {
  const isActive = Boolean(state.chat && state.chat.id === chat.id);
  const menuButton = el(
    "button",
    {
      class: "chat-row-menu icon-btn icon-btn-sm",
      type: "button",
      "aria-haspopup": "menu",
      "aria-expanded": "false",
      "aria-label": t("chat.menu.label", { title: chat.title }),
      title: t("chat.menu.actions"),
    },
    [icon("more", { size: 15 })]
  );
  menuButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openMenu(menuButton, [
      {
        label: t(chat.pinned ? "chat.menu.unpin" : "chat.menu.pin"),
        icon: "pin",
        onSelect: () => togglePin(chat),
      },
      { label: t("chat.menu.rename"), icon: "edit", onSelect: () => renameChat(chat) },
      {
        label: t(chat.archived ? "chat.menu.unarchive" : "chat.menu.archive"),
        icon: chat.archived ? "unarchive" : "archive",
        onSelect: () => toggleArchive(chat),
      },
      { label: t("chat.menu.delete"), icon: "trash", danger: true, onSelect: () => deleteChat(chat) },
    ]);
  });

  const link = el(
    "a",
    {
      class: `chat-list-link${isActive ? " is-active" : ""}`,
      href: `/app/chat?chat=${encodeURIComponent(chat.id)}`,
      "aria-current": isActive ? "true" : null,
      "data-chat-id": chat.id,
      tabindex: isActive ? "0" : "-1",
    },
    [
      el("span", { class: "chat-list-title" }, [
        chat.pinned ? icon("pin", { size: 11, className: "pin-mark" }) : null,
        el("span", { class: "chat-list-title-text", text: chat.title }),
      ]),
      el("span", {
        class: "chat-list-meta",
        text: t("chat.row.meta", { relative: formatRelative(chat.updatedAt), count: chat.messages.length }),
      }),
    ]
  );

  link.addEventListener("click", (event) => {
    event.preventDefault();
    switchToChat(chat);
  });

  return el("li", { class: "chat-list-item" }, [
    el("div", { class: "chat-list-row" }, [link, menuButton]),
  ]);
}

function renderSidebar() {
  const list = qs("#chat-list");
  const empty = qs("#sidebar-empty");
  if (!list) return;
  clear(list);
  const term = state.search.trim().toLowerCase();
  const visible = state.chats
    .filter((chat) => (state.showArchived ? true : !chat.archived))
    .filter((chat) => (term ? chat.title.toLowerCase().includes(term) : true));
  const groups = groupChats(visible);
  for (const group of groups) {
    const headingId = `chat-group-${group.id}`;
    list.append(
      el("li", { class: "chat-group-head", role: "presentation" }, [
        el("h3", { class: "chat-group-title", id: headingId, text: t(group.labelKey) }),
      ])
    );
    for (const chat of group.chats) {
      const item = chatListItem(chat);
      item.setAttribute("role", "listitem");
      list.append(item);
    }
  }
  if (groups.length && groups.every((group) => group.chats.length === 0)) clear(list);
  if (empty) {
    empty.hidden = visible.length > 0;
    if (visible.length === 0) {
      if (state.showArchived) setText(empty, t("chat.sidebar.emptyArchived"));
      else if (archivedCount() > 0) setText(empty, t("chat.sidebar.allArchived"));
      else setText(empty, t("chat.sidebar.empty"));
    }
  }
  renderArchivedToggle();
}

function messageNode(message) {
  const isUser = message.role === "user";
  const showTime = !state.settings || state.settings.showTimestamps !== false;
  const article = el("article", {
    class: `message message-${message.role}`,
    "data-message-id": message.id,
  });
  if (message.role === "system-note") {
    article.append(el("p", { class: "system-note-text", text: message.content }));
    return article;
  }
  const meta = el("div", { class: "message-meta" }, [
    el("span", {
      class: "message-author",
      text: isUser
        ? t("chat.message.you")
        : message.provider
          ? providerName(message.provider)
          : t("chat.message.assistant"),
    }),
    !isUser && message.model ? el("span", { class: "message-model", text: message.model }) : null,
    el("span", { class: "message-dot", "aria-hidden": "true" }),
    timestampNode(message.createdAt, { visible: showTime }),
    message.partial ? el("span", { class: "badge badge-muted", text: t("badge.partial") }) : null,
    message.continued ? el("span", { class: "badge badge-muted", text: t("badge.continued") }) : null,
  ]);
  article.append(meta);
  const body = el("div", { class: "message-body", "data-preserve-content": "true" });
  article.append(body);
  const details = !isUser ? detailsPanel(message, message.provider ? providerName(message.provider) : "") : null;
  if (details) article.append(details);
  article.append(buildMessageActions(message));
  return article;
}

async function paintMessageBody(body, message, { final }) {
  /* System notes render their own text node and have no body element. */
  if (!body) return;
  if (message.images && message.images.length && state.image) {
    body.replaceChildren();
    await state.image.renderMessageImages(body, message);
    return;
  }
  if (message.role === "assistant" && final) {
    try {
      const renderer = await state.renderer;
      body.replaceChildren();
      const wrapper = el("div", { class: "markdown" });
      wrapper.innerHTML = renderer.render(message.content);
      body.append(wrapper);
      addCodeCopyButtons(wrapper);
      decorateTables(wrapper);
      if (containsMath(message.content)) {
        try {
          const { katex, purifier } = await loadKatex();
          renderMathInElement(wrapper, { katex, purifier });
        } catch (error) {
          /* the raw text stays readable when the math renderer is unavailable */
        }
      }
      return;
    } catch (error) {
      body.replaceChildren(el("p", { class: "markdown-plain", text: message.content }));
      return;
    }
  }
  body.replaceChildren(el("p", { class: "markdown-plain", text: message.content }));
}

function addCodeCopyButtons(container) {
  const blocks = container.querySelectorAll("pre > code");
  blocks.forEach((code) => {
    const pre = code.parentElement;
    if (!pre || pre.dataset.copyReady) return;
    pre.dataset.copyReady = "true";
    const wrapper = el("div", { class: "code-block" });
    const button = el("button", {
      class: "btn btn-small code-copy",
      type: "button",
      text: t("common.copy"),
    });
    button.addEventListener("click", async () => {
      const copied = await copyToClipboard(code.textContent || "");
      showToast(copied ? t("chat.toast.codeCopied") : t("chat.toast.copyBlocked"), {
        kind: copied ? "info" : "warn",
      });
    });
    pre.replaceWith(wrapper);
    wrapper.append(button, pre);
  });
}

function buildMessageActions(message) {
  if (message.role === "user") {
    return el("div", { class: "message-actions" }, [
      actionButton("copy", t("chat.message.copy"), async () => {
        const copied = await copyToClipboard(message.content);
        showToast(copied ? t("chat.toast.copied") : t("chat.toast.copyBlocked"), {
          kind: copied ? "info" : "warn",
        });
      }),
    ]);
  }
  if (message.role === "system-note") return el("div", { class: "message-actions" }, []);
  if (message.images && message.images.length) return el("div", { class: "message-actions" }, []);
  const actions = el("div", { class: "message-actions" }, [
    actionButton("copy", t("chat.message.copy"), async () => {
      const copied = await copyToClipboard(message.content);
      showToast(copied ? t("chat.toast.copied") : t("chat.toast.copyBlocked"), {
        kind: copied ? "info" : "warn",
      });
    }),
    actionButton("refresh", t("chat.message.retry"), () => {
      openModelPicker({
        title: t("chat.message.retryTitle"),
        onSelect: (entry) => retryMessageFrom(message.id, entry),
      });
    }),
  ]);
  if (message.partial) {
    actions.append(
      actionButton("send", t("chat.message.continue"), () => {
        openModelPicker({
          title: t("chat.message.continueTitle"),
          onSelect: (entry) => {
            state.lastFailure = null;
            runTurn(entry, { continueFrom: message.id });
          },
        });
      })
    );
  }
  return actions;
}

function actionButton(iconName, label, handler) {
  const button = el(
    "button",
    {
      class: "btn btn-sm btn-quiet",
      type: "button",
      "aria-label": label,
      title: label,
    },
    [icon(iconName, { size: 14 }), el("span", { class: "btn-label", text: label })]
  );
  button.addEventListener("click", handler);
  return button;
}

/**
 * Re-translate only the chrome around each message: date separators,
 * meta line, response details and action buttons. The .message-body
 * element itself is left untouched, preserving streamed text, code
 * blocks, math and the original language of every message.
 */
function refreshMessageChrome() {
  const log = qs("#chat-log");
  if (!log || !state.chat) { renderMessages(); return; }
  const messages = state.chat.messages || [];
  const nodes = [...log.querySelectorAll(".message")];
  if (nodes.length !== messages.length) { renderMessages(); return; }
  const scrollTop = log.scrollTop;
  messages.forEach((message, index) => {
    const node = nodes[index];
    if (!node || node.dataset.messageId !== message.id) return;
    if (message.role === "system-note") return;
    const fresh = messageNode(message);
    const meta = node.querySelector(".message-meta");
    const freshMeta = fresh.querySelector(".message-meta");
    if (meta && freshMeta) meta.replaceWith(freshMeta);
    const details = node.querySelector(".message-details");
    const freshDetails = fresh.querySelector(".message-details");
    if (details && freshDetails) {
      freshDetails.open = details.open;
      details.replaceWith(freshDetails);
    } else if (!details && freshDetails) {
      const body = node.querySelector(".message-body");
      if (body) body.after(freshDetails);
    } else if (details && !freshDetails) {
      details.remove();
    }
    const actions = node.querySelector(".message-actions");
    const freshActions = fresh.querySelector(".message-actions");
    if (actions && freshActions) actions.replaceWith(freshActions);
    /* Date separator directly above this message, if one was rendered. */
    const previous = node.previousElementSibling;
    if (previous && previous.classList.contains("date-separator")) {
      const bucket = bucketForMessage(message.createdAt);
      const span = previous.querySelector("span");
      if (span) span.textContent = bucket.label;
    }
  });
  log.scrollTop = scrollTop;
}

function renderMessages() {
  const log = qs("#chat-log");
  const empty = qs("#empty-state");
  if (!log) return;
  const previousTop = log.scrollTop;
  const previousHeight = log.scrollHeight;
  state.virtualBusy = false;
  clear(log);
  const chat = state.chat;
  const messages = chat ? chat.messages : [];
  const printing = state.chatUI && state.chatUI.isPrinting();
  const virtual = shouldVirtualize(messages.length) && !printing;
  let first = 0;
  let last = messages.length;
  if (virtual) {
    const heights = estimateHeights(messages);
    const window = computeVirtualWindow({
      scrollTop: previousTop,
      viewport: log.clientHeight || 600,
      heights,
      overscan: 6,
    });
    first = window.start;
    last = window.end;
    if (window.topPadding > 0) {
      const spacer = el("div", { class: "virtual-spacer", "aria-hidden": "true" });
      spacer.style.height = `${window.topPadding}px`;
      log.append(spacer);
    }
  }
  messages.slice(first, last).forEach((message, offset) => {
    const index = first + offset;
    const bucket = bucketForMessage(message.createdAt);
    const previous = index > 0 ? bucketForMessage(messages[index - 1].createdAt) : null;
    if (bucket.key !== previous?.key) {
      log.append(
        el("div", { class: "date-separator", role: "separator" }, [
          el("span", { text: bucket.label }),
        ])
      );
    }
    const node = messageNode(message);
    node.setAttribute("aria-setsize", String(messages.length));
    node.setAttribute("aria-posinset", String(index + 1));
    log.append(node);
    const bodyEl = node.querySelector(".message-body");
    if (bodyEl) {
      paintMessageBody(bodyEl, message, {
        final: message.role !== "assistant" || !message.partial,
      });
    }
    node.dataset.index = String(index);
  });
  if (virtual) {
    const heights = estimateHeights(messages);
    const window = computeVirtualWindow({
      scrollTop: previousTop,
      viewport: log.clientHeight || 600,
      heights,
      overscan: 6,
    });
    if (window.bottomPadding > 0) {
      const spacer = el("div", { class: "virtual-spacer", "aria-hidden": "true" });
      spacer.style.height = `${window.bottomPadding}px`;
      log.append(spacer);
    }
    state.heights = heights;
  }
  log.dataset.virtual = virtual ? "true" : "false";
  if (virtual) {
    log.scrollTop = previousTop;
    window.requestAnimationFrame(() => {
      for (const node of log.querySelectorAll(".message")) {
        const index = Number(node.dataset.index);
        const message = messages[index];
        if (message && node.offsetHeight > 0) message._measuredHeight = node.offsetHeight;
      }
      const added = log.scrollHeight - previousHeight;
      if (added !== 0 && previousTop > 0) log.scrollTop = previousTop + added;
      state.virtualBusy = false;
    });
    state.virtualBusy = true;
  }
  if (empty) empty.hidden = messages.length > 0;
  renderEmptyState();
  renderErrorActions();
  if (!state.chatUI) scrollLogToBottom();
  if (state.chatUI) state.chatUI.afterRender();
}

function renderEmptyState() {
  const empty = qs("#empty-state");
  if (!empty) return;
  const hasKeys = usableEntries().length > 0;
  const messageCount = state.chat ? state.chat.messages.length : 0;
  clear(empty);
  empty.hidden = messageCount > 0;
  if (messageCount > 0) return;
  if (!hasKeys) {
    empty.append(
      el("h2", { class: "empty-title", text: t("chat.empty.addKey.title") }),
      el("p", {
        class: "empty-text",
        text: t("chat.empty.addKey.text"),
      }),
      el("a", { class: "btn btn-primary", href: "/settings#api-keys", text: t("chat.empty.addKey.action") })
    );
    return;
  }
  const entry = activeEntry();
  empty.append(
    el("h2", { class: "empty-title", text: t("chat.empty.start.title") }),
    el("p", {
      class: "empty-text",
      text: entry
        ? t("chat.empty.start.text", { model: entry.model, provider: entry.name })
        : t("chat.empty.start.none"),
    })
  );
}

function renderErrorActions() {
  const host = qs("#chat-actions");
  if (!host) return;
  clear(host);
  const failure = state.lastFailure;
  if (!failure) return;
  host.append(
    el("div", { class: "error-panel", role: "alert" }, [
      el("p", { class: "error-title", text: t("chat.error.title") }),
      el("p", { class: "error-text", text: failure.summary }),
      el("details", { class: "error-details" }, [
        el("summary", { text: t("chat.error.details") }),
        el("p", { class: "error-detail-text", text: redact(failure.detail || failure.summary) }),
      ]),
      el("div", { class: "error-actions" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: t("chat.error.retry"),
          on: { click: () => retryCurrentTurn() },
        }),
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("chat.message.retry"),
          on: {
            click: () =>
              openModelPicker({
                title: t("chat.error.retryTitle"),
                onSelect: (entry) => retryCurrentTurn(entry),
              }),
          },
        }),
      ]),
    ])
  );
}

function updateSendState() {
  const send = qs("#send-button");
  const input = qs("#composer-input");
  if (!send || !input) return;
  const empty = input.value.trim().length === 0;
  const busy = Boolean(state.streaming) || Boolean(state.image && state.image.isBusy());
  send.disabled = busy || empty || !currentEntry();
  updateEnhanceState();
}

function announceEnhance(text) {
  const live = qs("#enhance-status");
  if (live) setText(live, text || "");
}

function setEnhanceError(text) {
  const node = qs("#enhance-error");
  if (!node) return;
  setText(node, text || "");
  node.hidden = !text;
}

function updateEnhanceState() {
  const button = qs("#enhance-button");
  const input = qs("#composer-input");
  if (!button || !input) return;
  const entry = currentEntry();
  const allowed = canConvert({
    text: input.value,
    hasProvider: Boolean(entry && entry.keyStored),
    streaming: Boolean(state.streaming),
    busy: state.convertBusy,
  });
  button.disabled = !allowed;
  button.title = t(allowed ? "chat.enhance.title" : "chat.enhance.disabled");
}

function setEnhanceBusy(busy) {
  state.convertBusy = busy;
  const button = qs("#enhance-button");
  const cancel = qs("#enhance-cancel");
  const label = button ? button.querySelector(".enhance-label") : null;
  if (button) {
    button.setAttribute("aria-busy", String(busy));
    button.setAttribute("aria-label", t(busy ? "chat.enhance.busyLabel" : "chat.enhance"));
  }
  if (label) setText(label, t(busy ? "chat.enhance.busy" : "chat.enhance"));
  if (cancel) cancel.hidden = !busy;
  updateEnhanceState();
}

function refreshEnhanceActions() {
  const actions = qs("#enhance-actions");
  if (!actions) return;
  actions.hidden = !(state.converter && state.converter.canUndo());
}

function resetEnhance() {
  if (state.converter) state.converter.reset();
  setEnhanceError("");
  refreshEnhanceActions();
}

function undoEnhance() {
  if (!state.converter || !state.converter.undo()) return;
  const input = qs("#composer-input");
  refreshEnhanceActions();
  updateSendState();
  autoGrow(input);
  if (input) input.focus();
  announceEnhance(t("chat.enhance.undoDone"));
}

function openPromptLibrary() {
  openPromptsPicker({
    area: area(),
    returnFocusTo: qs("#prompts-button"),
    onInsert: (text) => insertPromptText(text),
  });
}

/** Insert library text into the composer, never destroying a draft. */
function insertPromptText(text) {
  const input = qs("#composer-input");
  if (!input) return;
  const current = input.value.trim();
  input.value = current ? `${current}\n\n${text}` : text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
}

async function startConversion() {
  const input = qs("#composer-input");
  if (!input) return;
  const imageMode = Boolean(state.image && state.image.isImage());
  const entry = currentEntry();
  let draft = input.value;
  if (state.composer) {
    const gate = await state.composer.gate(draft.trim());
    if (gate.action !== "send") return;
    draft = gate.text;
    if (input.value !== draft) input.value = draft;
  }
  if (
    !canConvert({
      text: draft,
      hasProvider: Boolean(entry && entry.keyStored),
      streaming: Boolean(state.streaming),
      busy: state.convertBusy,
    })
  ) {
    return;
  }
  const controller = new AbortController();
  state.convertController = controller;
  setEnhanceError("");
  setEnhanceBusy(true);
  announceEnhance(t("chat.enhance.started"));

  try {
    const result = await convertDraft({
      entries: imageMode ? state.image.entries() : state.entries,
      startId: entry.providerId,
      order: imageMode ? state.settings.imageFallbackOrder : state.settings.fallbackOrder,
      cooldowns: state.cooldowns,
      cooldownMinutes: state.settings.cooldownMinutes,
      text: draft.trim(),
      signal: controller.signal,
      request: async (attempt, text) => {
        const key = await state.vault.getKey(attempt.providerId).catch(() => "");
        if (!key) {
          const missing = new Error("No API key is configured.");
          missing.kind = "key_rejected";
          throw missing;
        }
        return api.enhanceText({
          provider: attempt.providerId,
          model: attempt.model,
          baseUrl: attempt.baseUrl,
          key,
          text,
          mode: imageMode ? "image" : "text",
          signal: controller.signal,
        });
      },
    });

    state.cooldowns = saveCooldowns(area(), result.cooldowns);
    if (result.rejected.length) {
      state.rejected = saveRejected(area(), [...state.rejected, ...result.rejected]);
    }
    renderModelButton();

    if (controller.signal.aborted) {
      announceEnhance(t("chat.enhance.cancelled"));
      return;
    }
    if (input.value !== draft) {
      announceEnhance(t("chat.enhance.changed"));
      return;
    }

    if (!state.converter) {
      state.converter = new DraftConverter(input, { box: qs(".composer-box") });
    }
    /* The first draft stays the undo target while it is converted again. */
    if (!state.converter.canUndo()) state.converter.remember(draft);
    state.converter.swap(result.prompt, { animate: !prefersReducedMotion() });
    autoGrow(input);
    refreshEnhanceActions();
    updateSendState();
    announceEnhance(t("chat.enhance.done"));
  } catch (error) {
    if (controller.signal.aborted) {
      announceEnhance(t("chat.enhance.cancelled"));
      return;
    }
    const detail = error instanceof EnhanceFailure ? error.message : "";
    setEnhanceError(
      detail ? t("chat.enhance.failedDetail", { detail }) : t("chat.enhance.failedSimple")
    );
    announceEnhance(t("chat.enhance.failed"));
  } finally {
    state.convertController = null;
    setEnhanceBusy(false);
  }
}

function autoGrow(input) {
  if (!input) return;
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
}

function setComposerState(busy) {
  const stop = qs("#stop-button");
  const input = qs("#composer-input");
  if (stop) stop.hidden = !busy;
  if (input) input.disabled = false;
  updateSendState();
}

async function askSwitch(plan) {
  return confirmAction({
    title: t("chat.error.switch.title"),
    message: t("chat.error.switch.message", {
      reason: plan.reason,
      model: providerLabel(plan.nextEntry),
    }),
    confirmLabel: t("chat.error.switch.confirm", { model: providerLabel(plan.nextEntry) }),
    cancelLabel: t("chat.error.switch.stay"),
  });
}

function insertNote(chat, text) {
  chat.messages.push({
    id: createId(),
    role: "system-note",
    content: text,
    provider: null,
    model: null,
    createdAt: Date.now(),
    partial: false,
  });
  touch(chat);
}

function systemPromptFor(providerId) {
  return modelOptionsFor(providerId).systemPrompt || null;
}

async function runTurn(startEntry, { continueFrom = null } = {}) {
  if (state.streaming) return;
  if (state.vault && state.vault.isLocked()) {
    if (state.chatUI) state.chatUI.showUnlock();
    return;
  }
  const chat = state.chat;
  if (!chat) return;
  state.lastFailure = null;
  state.streaming = { controller: new AbortController() };
  setComposerState(true);
  if (state.chatUI) state.chatUI.onStreamStart(startEntry);
  if (state.favicon) state.favicon.set("streaming");
  const failures = [];
  let entry = startEntry;
  let attempts = 0;
  let carryPartial = Boolean(continueFrom);
  const startedAt = Date.now();
  let firstTokenAt = null;
  let autoSwitched = false;
  let switchReason = null;
  let thresholdSwitched = false;
  if (!continueFrom) {
    const preSwitch = maybeThresholdSwitch(entry.providerId);
    if (preSwitch && preSwitch.action === "switch" && preSwitch.targetId) {
      entry = entryById(preSwitch.targetId) || entry;
      thresholdSwitched = true;
      switchReason = "threshold";
    }
  }
  const promptText = chat.messages.filter((item) => item.role !== "assistant").map((item) => item.content).join("\n");

  try {
    while (attempts < MAX_KEYLESS_ATTEMPTS) {
      attempts += 1;
      saveKeyMetaList(state.area, markKeyUsed(loadKeyMetaList(state.area), entry.providerId));
      const baseOptions = modelOptionsFor(entry.providerId);
      const options = {
        ...baseOptions,
        /* UI language (getLanguage) is deliberately NOT consulted here.
           Only an explicit settings.replyLanguage adds an instruction;
           "auto" sends the system prompt exactly as the user wrote it. */
        systemPrompt: applyReplyLanguage(
          chat.systemPrompt || baseOptions.systemPrompt,
          state.settings
        ),
      };
      const history = state.image
        ? state.image.historyForModel(chat.messages.slice())
        : chat.messages.slice();

      const handoff = planHandoff({
        messages: history,
        contextWindow: entry.contextWindow,
        systemPrompt: options.systemPrompt,
        maxOutputTokens: options.maxTokens,
      });
      if (handoff.needsSummary) {
        if (!chat.summary && handoff.messagesToSummarize.length) {
          try {
            const key = await state.vault.getKey(entry.providerId);
            const summary = await api.summarizeConversation({
              provider: entry.providerId,
              model: entry.model,
              baseUrl: entry.baseUrl,
              key,
              messages: buildSummaryMessages(handoff.messagesToSummarize),
              signal: state.streaming.controller.signal,
            });
            if (summary) chat.summary = summary;
          } catch (error) {
            /* trimming still continues without a summary */
          }
        }
        insertNote(
          chat,
          handoffNote(handoff.trimmedCount, providerName(entry.providerId), Boolean(chat.summary))
        );
      }

      let outgoing = handoff.needsSummary
        ? attachSummary(handoff, chat.summary).messages
        : handoff.messages;
      if (carryPartial) {
        outgoing = [...outgoing, { role: "user", content: CONTINUE_INSTRUCTION }];
      }

      const assistant = {
        id: createId(),
        role: "assistant",
        content: "",
        provider: entry.providerId,
        model: entry.model,
        createdAt: Date.now(),
        partial: true,
        continued: carryPartial,
      };
      chat.messages.push(assistant);
      touch(chat);
      const nodes = { message: assistant };
      renderMessages();
      const currentNode = qs(`[data-message-id="${assistant.id}"]`);
      const body = currentNode ? currentNode.querySelector(".message-body") : null;

      const key = await state.vault.getKey(entry.providerId).catch(() => "");
      if (!key) {
        failures.push({ providerId: entry.providerId, provider: entry.name, reason: "no key stored" });
        chat.messages = chat.messages.filter((message) => message.id !== assistant.id);
        const plan = planRecovery({
          failure: { kind: "key_rejected", message: "No API key is configured." },
          activeId: entry.providerId,
          order: state.settings.fallbackOrder,
          entries: state.entries,
          cooldowns: state.cooldowns,
          autoSwitch: state.settings.autoSwitch,
        });
        if (plan.action === "switch" && plan.nextId) {
          insertNote(chat, switchMessage(entry, plan.nextEntry, "no key configured"));
          entry = entryById(plan.nextId);
          carryPartial = false;
          continue;
        }
        throw new StreamFailure({ kind: "key_rejected", message: "No API key is configured." });
      }

      try {
        await api.streamChat({
          provider: entry.providerId,
          model: entry.model,
          messages: outgoing,
          system: options.systemPrompt || null,
          temperature: options.temperature,
          maxTokens: options.maxTokens,
          baseUrl: entry.baseUrl,
          key,
          signal: state.streaming.controller.signal,
          onEvent: (event) => {
            if (event.type === "chunk") {
              if (!firstTokenAt) firstTokenAt = Date.now();
              assistant.content += event.data && event.data.text ? event.data.text : "";
              if (body) body.replaceChildren(el("p", { class: "markdown-plain", text: assistant.content }));
              if (state.composer) state.composer.refresh();
            } else if (event.type === "usage") {
              const data = event.data || {};
              recordTokens(
                entry.providerId,
                (Number(data.input_tokens) || 0) + (Number(data.output_tokens) || 0)
              );
            } else if (event.type === "usage_limit") {
              recordHeaderUsage(entry.providerId, event.data);
            } else if (event.type === "done") {
              assistant.partial = false;
            } else if (event.type === "error") {
              throw new StreamFailure(event.data || {});
            }
          },
        });
        assistant.partial = false;
        assistant.details = buildDetails({
          provider: entry.providerId,
          model: entry.model,
          startedAt,
          firstTokenAt,
          promptText,
          replyText: assistant.content,
          autoSwitch: autoSwitched || thresholdSwitched,
        });
        if (assistant.details) {
          assistant.details.switchReason = switchReason || "manual";
        }
        touch(chat);
        state.activeId = entry.providerId;
        area().set(ACTIVE_MODEL_KEY, entry.providerId);
        await persistChat();
        renderMessages();
        renderModelButton();
        refreshUsageReadout();
        maybeThresholdSwitch(entry.providerId);
        return;
      } catch (failure) {
        const aborted = state.streaming && state.streaming.controller.signal.aborted;
        if (aborted) {
          assistant.partial = true;
          assistant.continued = Boolean(carryPartial);
          touch(chat);
          await persistChat();
          renderMessages();
          showToast(t("chat.toast.stopped"));
          return;
        }
        const classified = classifyFailure({
          kind: failure.kind,
          status: failure.status,
          message: failure.message,
        });
        const keptText = assistant.content;
        assistant.partial = Boolean(keptText);
        if (!keptText) {
          chat.messages = chat.messages.filter((message) => message.id !== assistant.id);
        }
        touch(chat);
        await persistChat();
        failures.push({
          providerId: entry.providerId,
          provider: entry.name,
          reason: classified.reason,
        });
        if (classified.kind === "key_rejected") {
          state.rejected = saveRejected(area(), [...state.rejected, entry.providerId]);
        }
        if (shouldCoolDown(classified.kind, classified.reason)) {
          state.cooldowns = saveCooldowns(
            area(),
            startCooldown(state.cooldowns, entry.providerId, state.settings.cooldownMinutes)
          );
        }
        renderModelButton();

        const plan = planRecovery({
          failure: { kind: failure.kind, status: failure.status, message: failure.message },
          activeId: entry.providerId,
          order: state.settings.fallbackOrder,
          entries: state.entries,
          cooldowns: state.cooldowns,
          autoSwitch: state.settings.autoSwitch,
        });

        if (plan.action === "switch" && plan.nextId) {
          insertNote(chat, switchMessage(entry, plan.nextEntry, plan.reason));
          carryPartial = Boolean(keptText);
          autoSwitched = true;
          switchReason = classified.reason;
          entry = entryById(plan.nextId);
          continue;
        }
        if (plan.action === "prompt" && plan.nextId) {
          const accepted = await askSwitch(plan);
          if (accepted) {
            insertNote(chat, switchMessage(entry, plan.nextEntry, plan.reason));
            carryPartial = Boolean(keptText);
            autoSwitched = true;
            switchReason = classified.reason;
            entry = entryById(plan.nextId);
            continue;
          }
        }
        failTurn(failures, failureText(entry.providerId, classified));
        return;
      }
    }
    failTurn(failures, "The retry limit for this message was reached.");
  } finally {
    state.streaming = null;
    setComposerState(false);
    renderErrorActions();
    renderModelButton();
    if (state.composer) state.composer.refresh();
    const failed = Boolean(state.lastFailure);
    if (state.favicon) state.favicon.finish({ failed });
    alertIfAllowed({
      settings: state.settings,
      outcome: failed ? "failed" : "finished",
    });
    if (state.chatUI) state.chatUI.onStreamEnd({ ok: !failed });
  }
}

function failTurn(failures, detail) {
  const summary = failureSummary(failures) || "No model answered.";
  state.lastFailure = { summary, detail };
  const chat = state.chat;
  if (chat) {
    insertNote(chat, t("chat.note.noAnswer"));
    persistChat();
  }
  renderMessages();
}

async function retryCurrentTurn(entry = null) {
  if (!state.chat || state.streaming) return;
  const target = entry || activeEntry();
  if (!target) {
    showToast(t("chat.toast.addKeyFirst"), { kind: "warn" });
    return;
  }
  state.lastFailure = null;
  await runTurn(target);
}

async function retryMessageFrom(messageId, entry) {
  if (state.streaming || !state.chat) return;
  const index = state.chat.messages.findIndex((message) => message.id === messageId);
  if (index === -1) return;
  state.chat.messages = state.chat.messages.slice(0, index);
  touch(state.chat);
  await persistChat();
  renderMessages();
  state.lastFailure = null;
  await runTurn(entry);
}

function openModelPicker({ title = t("chat.toolbar.model.choose"), onSelect }) {
  const dialog = el("dialog", {
    class: "dialog dialog-wide",
    id: "model-dialog",
    "aria-labelledby": "model-dialog-title",
  });
  const chip = qs("#model-picker-button");
  if (chip) chip.setAttribute("aria-expanded", "true");
  const close = () => {
    if (typeof dialog.close === "function") dialog.close();
    dialog.remove();
    if (chip) chip.setAttribute("aria-expanded", "false");
  };
  const list = el("ul", { class: "model-list" });
  for (const entry of state.entries) {
    const usable = entry.keyStored && entry.status !== "rejected";
    const isActive = activeEntry() && activeEntry().providerId === entry.providerId;
    const button = el(
      "button",
      {
        class: `model-option${isActive ? " is-active" : ""}`,
        type: "button",
        disabled: !usable,
      },
      [
        el("span", { class: "model-option-name" }, [
          el("strong", { text: providerName(entry.providerId) }),
          el("span", { class: "model-option-model", text: entry.model || "no model name set" }),
        ]),
        el("span", { class: `badge badge-${entry.status}`, text: statusLabel(entry.status) }),
      ]
    );
    if (usable) {
      button.addEventListener("click", () => {
        close();
        onSelect(entry);
      });
    }
    if (!usable) {
      button.setAttribute("aria-disabled", "true");
    }
    list.append(el("li", {}, [button]));
  }
  dialog.append(
    el("h2", { class: "dialog-title", id: "model-dialog-title", text: title }),
    el("p", {
      class: "dialog-hint",
      text: t("chat.modelDialog.hint"),
    }),
    list,
    el("div", { class: "dialog-actions" }, [
      el("a", { class: "btn", href: "/settings#api-keys", text: t("chat.modelDialog.manage") }),
      el("button", {
        class: "btn btn-primary",
        type: "button",
        text: t("common.close"),
        on: { click: close },
      }),
    ])
  );
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  document.body.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "open");
  const first = dialog.querySelector(".model-option:not([disabled])");
  if (first) first.focus();
}

async function selectActive(providerId) {
  state.activeId = providerId;
  area().set(ACTIVE_MODEL_KEY, providerId);
  if (state.chat) {
    state.chat.manualOverride = true;
    touch(state.chat);
    await persistChat();
    showToast(t("usage.manualOn"));
  }
  renderModelButton();
  renderEmptyState();
  setComposerState(Boolean(state.streaming));
  refreshUsageReadout();
}

async function ensureChat(firstMessageText) {
  if (!state.chat) {
    const chat = {
      id: createId(),
      title: chatTitleFromMessage(firstMessageText),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      summary: "",
      messages: [],
      manualOverride: false,
    };
    state.chat = chat;
    area().set(ACTIVE_CHAT_KEY, chat.id);
    const url = new URL(window.location.href);
    url.searchParams.set("chat", chat.id);
    url.searchParams.delete("new");
    window.history.replaceState({}, "", url);
  }
  return state.chat;
}

async function newChat() {
  if (state.streaming) {
    showToast(t("chat.toast.stopFirst"), { kind: "warn" });
    return;
  }
  state.chat = null;
  state.thresholdNotice = "";
  resetEnhance();
  if (state.image) state.image.reset();
  area().remove(ACTIVE_CHAT_KEY);
  const url = new URL(window.location.href);
  url.searchParams.delete("chat");
  url.searchParams.set("new", "1");
  window.history.replaceState({}, "", url);
  renderMessages();
  renderSidebar();
  const input = qs("#composer-input");
  if (input) input.focus();
}

function bindComposer() {
  const form = qs("#composer");
  const input = qs("#composer-input");
  const stop = qs("#stop-button");
  if (input) state.converter = new DraftConverter(input, { box: qs(".composer-box") });
  if (form) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const raw = input.value.trim();
      if (!raw) return;
      if (isSlashQuery(raw)) return;
      const gate = state.composer ? await state.composer.gate(raw) : { action: "send", text: raw };
      if (gate.action !== "send") return;
      const text = String(gate.text || "").trim();
      if (!text) return;
      if (state.image && state.image.isImage()) {
        input.value = "";
        if (state.composer) state.composer.reset();
        if (state.chatUI) state.chatUI.cleared();
        resetEnhance();
        updateSendState();
        autoGrow(input);
        if (state.image.activeEntry()) {
          await state.image.submit(text);
          renderSidebar();
        } else {
          showToast(t("image.addKeyFirst"), { kind: "warn" });
        }
        return;
      }
      const entry = activeEntry();
      if (!entry) {
        showToast(t("chat.toast.addKeyFirst"), { kind: "warn" });
        return;
      }
      input.value = "";
      if (state.composer) state.composer.reset();
      if (state.chatUI) state.chatUI.cleared();
      resetEnhance();
      updateSendState();
      autoGrow(input);
      const chat = await ensureChat(text);
      state.lastFailure = null;
      chat.messages.push({
        id: createId(),
        role: "user",
        content: text,
        provider: null,
        model: null,
        createdAt: Date.now(),
        partial: false,
      });
      if (chat.messages.filter((message) => message.role === "user").length === 1) {
        chat.title = chatTitleFromMessage(text);
        document.title = t("app.title.chatNamed", { title: chat.title });
      }
      touch(chat);
      await persistChat();
      renderMessages();
      renderSidebar();
      await runTurn(entry);
    });
  }
  if (input) {
    input.addEventListener("keydown", (event) => {
      const modified = event.ctrlKey || event.metaKey;
      if (
        modified &&
        !event.shiftKey &&
        event.key.toLowerCase() === "z" &&
        state.converter &&
        state.converter.canUndo()
      ) {
        event.preventDefault();
        undoEnhance();
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        if (isSlashQuery(input.value)) return;
        event.preventDefault();
        if (form) form.requestSubmit();
      }
    });
    input.addEventListener("input", () => {
      if (!input.value.trim()) resetEnhance();
      else refreshEnhanceActions();
      updateSendState();
      autoGrow(input);
    });
    autoGrow(input);
  }
  const enhanceButton = qs("#enhance-button");
  if (enhanceButton) enhanceButton.addEventListener("click", () => startConversion());
  const promptsButton = qs("#prompts-button");
  if (promptsButton) promptsButton.addEventListener("click", () => openPromptLibrary());
  const enhanceAgain = qs("#enhance-again");
  if (enhanceAgain) enhanceAgain.addEventListener("click", () => startConversion());
  const enhanceUndo = qs("#enhance-undo");
  if (enhanceUndo) enhanceUndo.addEventListener("click", undoEnhance);
  const enhanceCancel = qs("#enhance-cancel");
  if (enhanceCancel) {
    enhanceCancel.addEventListener("click", () => {
      if (state.convertController) state.convertController.abort();
    });
  }
  if (stop) {
    stop.addEventListener("click", () => {
      if (state.streaming) state.streaming.controller.abort();
    });
  }
}

function bindChrome() {
  const picker = qs("#model-picker-button");
  if (picker) {
    picker.addEventListener("click", () => {
      if (state.image && state.image.isImage()) {
        state.image.openPicker();
        return;
      }
      openModelPicker({
        title: t("chat.toolbar.model.choose"),
        onSelect: (entry) => selectActive(entry.providerId),
      });
    });
  }
  const toggle = qs("#auto-switch-toggle");
  if (toggle) {
    toggle.addEventListener("click", async () => {
      state.settings.autoSwitch = !state.settings.autoSwitch;
      saveSettings(area(), state.settings);
      window.dispatchEvent(
        new CustomEvent("switchyard:settings", { detail: { settings: state.settings } })
      );
      renderAutoSwitch();
      showToast(t(state.settings.autoSwitch ? "chat.toast.autoOn" : "chat.toast.autoOff"));
    });
  }
  const newButton = qs("#new-chat");
  if (newButton) newButton.addEventListener("click", newChat);
  const search = qs("#chat-search");
  if (search) {
    search.addEventListener("input", () => {
      state.search = search.value;
      renderSidebar();
    });
  }
  const archivedToggle = qs("#archived-toggle");
  if (archivedToggle) {
    archivedToggle.addEventListener("click", () => {
      state.showArchived = !state.showArchived;
      renderSidebar();
    });
  }
  const sidebarToggle = qs("#sidebar-toggle");
  if (sidebarToggle) {
    sidebarToggle.addEventListener("click", () => {
      const open = document.body.classList.toggle("sidebar-open");
      sidebarToggle.setAttribute("aria-expanded", String(open));
    });
  }
  bindChatListKeys();
  const searchInput = qs("#chat-search");
  document.addEventListener("keydown", (event) => {
    const modified = event.ctrlKey || event.metaKey;
    const target = event.target;
    const typing =
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
    if (event.key === "/" && !typing && !modified && searchInput) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
    if (event.key === "Escape" && document.activeElement === searchInput && searchInput) {
      searchInput.blur();
    }
  });
  window.addEventListener("storage", (event) => {
    if (event.key === SETTINGS_KEY) {
      state.settings = loadSettings(area());
      renderAutoSwitch();
      renderModelButton();
    }
  });
}

function bindChatListKeys() {
  const list = qs("#chat-list");
  if (!list) return;
  let buffer = "";
  let timer = 0;
  const links = () => Array.from(list.querySelectorAll(".chat-list-link"));
  const focusAt = (index) => {
    const items = links();
    const target = items[index];
    if (!target) return;
    items.forEach((link) => link.setAttribute("tabindex", "-1"));
    target.setAttribute("tabindex", "0");
    target.focus();
  };
  list.addEventListener("keydown", (event) => {
    const items = links();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusAt(moveIndex(current, event.key === "ArrowDown" ? 1 : -1, items.length));
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusAt(edgeIndex(event.key === "End" ? "end" : "start", items.length));
      return;
    }
    const chatId = items[current] ? items[current].dataset.chatId : "";
    const chat = state.chats.find((entry) => entry.id === chatId) || null;
    if (event.key === "F2" && chat) {
      event.preventDefault();
      renameChat(chat);
      return;
    }
    if (event.key === "Delete" && chat) {
      event.preventDefault();
      deleteChat(chat);
      return;
    }
    if (event.key.length === 1 && /[a-z0-9 ]/i.test(event.key)) {
      window.clearTimeout(timer);
      buffer = typeAheadAdd(buffer, event.key);
      timer = window.setTimeout(() => {
        buffer = "";
      }, 600);
      const index = typeAheadIndex(buffer, state.chats.map((entry) => entry.title), current);
      if (index >= 0) {
        const target = state.chats[index];
        const found = items.findIndex((link) => link.dataset.chatId === target.id);
        if (found >= 0) focusAt(found);
      }
    }
  });
}

function paintComposerIcons() {
  const slots = [
    ["#new-chat-icon", "plus", 14],
    ["#sidebar-toggle-icon", "menu", 16],
    ["#send-icon", "arrowUp", 14],
    ["#enhance-icon", "spark", 14],
    ["#prompts-icon", "textMode", 14],
    ["#chat-search-icon", "search", 14],
  ];
  for (const [selector, name, size] of slots) {
    const host = qs(selector);
    if (host) {
      clear(host);
      host.append(icon(name, { size }));
    }
  }
  const stop = qs("#stop-button");
  if (stop && !stop.querySelector("svg")) {
    stop.prepend(icon("stop", { size: 12 }));
  }
}

function downloadFile(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = el("a", { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function exportChat(format) {
  const chat = state.chat;
  if (!chat) return;
  if (format === "pdf") {
    if (state.chatUI) state.chatUI.printChat();
    return;
  }
  if (format === "text") {
    downloadFile(exportFilename(chat, "text"), chatToText(chat, t), "text/plain");
    showToast(t("export.done"));
    return;
  }
  try {
    const renderer = await state.renderer;
    const imageMap = {};
    if (state.image) {
      const records = await state.image.collectChatImages(chat.id);
      const exported = await exportImageRecords(records);
      for (const record of exported) {
        const source = records.find((item) => item.id === record.id);
        imageMap[record.id] = {
          src: record.data,
          alt: source && state.image ? state.image.altText(source) : record.prompt,
          prompt: record.prompt,
        };
      }
    }
    const html = chatsToHtml([chat], t, {
      render: (text) => renderer.render(text),
      title: chat.title,
      imageMap,
    });
    downloadFile(exportFilename(chat, "html"), html, "text/html");
    showToast(t("export.done"));
  } catch (error) {
    showToast(t("settings.data.exportFailed"), { kind: "warn" });
  }
}

async function findInChat() {
  const chat = state.chat;
  if (!chat) return;
  const term = await promptText({
    title: t("chat.find.title"),
    label: t("chat.find.label"),
    confirmLabel: t("common.search"),
  });
  if (!term || !term.trim()) return;
  const needle = term.trim().toLowerCase();
  const index = chat.messages.findIndex((message) =>
    String(message.content || "").toLowerCase().includes(needle)
  );
  if (index === -1) {
    showToast(t("chat.find.none"), { kind: "warn" });
    return;
  }
  if (state.chatUI) state.chatUI.detachScroll();
  jumpToMessageIndex(index);
}

/** Scroll a message into view and flash it. Shared by find and deep links. */
function jumpToMessageIndex(index) {
  const chat = state.chat;
  if (!chat) return;
  const log = qs("#chat-log");
  if (log) {
    const heights = estimateHeights(chat.messages);
    log.scrollTop = scrollForMessage(index, heights, {
      viewport: log.clientHeight || 600,
      offset: 16,
    });
  }
  renderMessages();
  window.requestAnimationFrame(() => {
    const node = qs(`#chat-log .message[data-index="${index}"]`);
    if (!node) return;
    node.classList.add("is-found");
    node.setAttribute("tabindex", "-1");
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "center" });
    window.setTimeout(() => node.classList.remove("is-found"), 2500);
  });
}


function commandHooks() {
  return {
    hasChat: () => Boolean(state.chat),
    currentChat: () => state.chat,
    hasKey: () => usableEntries().length > 0,
    canConvert: () => {
      const input = qs("#composer-input");
      return canConvert({
        text: input ? input.value : "",
        hasProvider: Boolean(activeEntry()),
        streaming: Boolean(state.streaming),
        busy: state.convertBusy,
      });
    },
    canUndo: () => Boolean(state.converter && state.converter.canUndo()),
    convert: () => startConversion(),
    undoConvert: () => undoEnhance(),
    isStreaming: () => Boolean(state.streaming),
    stopGenerating: () => {
      if (state.streaming) state.streaming.controller.abort();
    },
    canRetry: () => Boolean(state.chat && state.lastFailure),
    retryLastReply: () => retryCurrentTurn(),
    listModels: () =>
      state.image && state.image.isImage()
        ? state.image.entries().filter((entry) => entry.keyStored && entry.status !== "rejected")
        : state.entries.filter((entry) => entry.keyStored && entry.status !== "rejected"),
    selectModel: (entry) =>
      state.image && state.image.isImage()
        ? state.image.setActive(entry.providerId)
        : selectActive(entry.providerId),
    setAutoSwitchThreshold: () => promptThreshold(state.area),
    autoSwitchThreshold: () => state.settings.autoSwitchThresholdPercent,
    setImageMode: (mode) => state.image && state.image.setMode(mode),
    isImageMode: () => Boolean(state.image && state.image.isImage()),
    openImages: () => window.location.assign("/images"),
    resumeAutomatic,
    listImageModels: () =>
      state.image
        ? state.image.entries().filter((entry) => entry.keyStored && entry.status !== "rejected")
        : [],
    selectImageModel: (entry) => state.image && state.image.setActive(entry.providerId),
    renameCurrentChat: () => (state.chat ? renameChat(state.chat) : null),
    deleteCurrentChat: () => (state.chat ? deleteChat(state.chat) : null),
    quickClear: () => state.chatUI && state.chatUI.quickClear(),
    lockNow: () => state.chatUI && state.chatUI.lockNow(),
    printChat: () => state.chatUI && state.chatUI.printChat(),
    chatSettings: () => state.chatUI && state.chatUI.chatSettingsPanel(),
    findInChat: () => findInChat(),
    pinCurrentChat: () => (state.chat ? togglePin(state.chat) : null),
    quoteSelection: () => {
      const selection = window.getSelection ? window.getSelection() : null;
      const text = selection ? String(selection.toString() || "").trim() : "";
      if (!text) {
        showToast(t("selection.none"), { kind: "warn" });
        return;
      }
      quoteIntoComposer(text);
      showToast(t("selection.quoted"));
    },
    exportFormat: (format) => exportChat(format),
    getStore: () => state.store,
    onSettingsChange: (settings) => {
      state.settings = settings;
      renderAutoSwitch();
      updateEnhanceState();
      if (state.chatUI) state.chatUI.refreshSettings();
    },
  };
}

async function init() {
  state.area = createJsonArea(getLocalStorage());
  state.sessionArea = createJsonArea(getSessionStorage());
  state.settings = loadSettings(state.area);
  initLayout({ area: state.area, autoWalkthrough: true, hooks: commandHooks() });
  state.settings.theme = resolveStoredTheme(state.area, state.settings.theme);
  setTheme(state.settings.theme, { persist: true });
  applyAccent(state.settings.accent);
  applyDyslexiaFont(state.settings.dyslexiaFont);
  state.configs = loadProviderConfigs(state.area);
  state.customApis = adoptLegacyCustomEndpoint(state.area, state.configs);
  setCustomApis(state.customApis);
  state.cooldowns = loadCooldowns(state.area);
  state.rejected = loadRejected(state.area);
  state.vault = createKeyVault({
    local: state.area,
    session: state.sessionArea,
    mode: state.settings.keyStorageMode,
  });
  state.favicon = installFavicon();
  state.tabs = createTabSync({
    onEvent: async (event) => {
      if (!event || !event.type) return;
      if (event.type === TAB_EVENT.settings) {
        state.settings = loadSettings(state.area);
        window.dispatchEvent(
          new CustomEvent("switchyard:settings", { detail: { settings: state.settings } })
        );
        renderAutoSwitch();
        renderModelButton();
        if (state.composer) state.composer.refresh();
        return;
      }
      if (event.type === TAB_EVENT.lock || event.type === TAB_EVENT.cleared) {
        if (state.chatUI) state.chatUI.applyExternal(event.type);
        return;
      }
      if (event.type === TAB_EVENT.deleted) {
        window.location.reload();
        return;
      }
      if (event.type === TAB_EVENT.chat && event.payload && event.payload.id) {
        const remote = await state.store.get(event.payload.id).catch(() => null);
        if (!remote) return;
        if (state.streaming && state.chat && state.chat.id === remote.id) return;
        const local = state.chat && state.chat.id === remote.id ? state.chat : null;
        const result = resolveChatConflict(local, remote);
        if (result.action === "accept") {
          state.chat = remote;
          renderMessages();
        } else if (result.action === "conflict") {
          const copy = conflictedCopy(remote, ` (${t("tabs.conflictCopy")})`);
          await state.store.save(copy);
          showToast(t("tabs.conflict"), { kind: "warn", timeout: 8000 });
        }
        state.chats = await state.store.list();
        renderSidebar();
      }
      if (event.type === TAB_EVENT.chats) {
        state.chats = await state.store.list();
        renderSidebar();
      }
    },
  });
  state.chatUI = createChatUI({
    area: state.area,
    sessionArea: state.sessionArea,
    vault: state.vault,
    getChat: () => state.chat,
    getSettings: () => state.settings,
    saveSettings: (next) => {
      state.settings = saveSettings(state.area, next);
      if (state.tabs) state.tabs.post(TAB_EVENT.settings, {});
    },
    persist: () => persistChat(),
    renderMessages,
    renderAll: () => renderMessages(),
    runTurn,
    activeEntry,
    selectEntry: (entry) => selectActive(entry.providerId),
    hasKey: () => usableEntries().length > 0,
    isStreaming: () => Boolean(state.streaming),
    modelChoices: () =>
      state.entries.filter((entry) => entry.keyStored && entry.status !== "rejected"),
    quote: quoteIntoComposer,
    onGlobalEvent: (type) => state.tabs && state.tabs.post(type),
    editMessage,
    regenerate,
    deleteMessage,
    selectVersion: pickVersion,
    onLocked: () => renderModelButton(),
    onUnlocked: () => {
      renderModelButton();
      renderMessages();
    },
  });
  if (state.settings.keyStorageMode === "passphrase") {
    showToast(t("settings.data.unlockStatusLocked"), {
      kind: "warn",
      timeout: 9000,
    });
  }
  setupSidebar({
    getSettings: () => state.settings,
    update: (patch) => {
      state.settings = { ...state.settings, ...patch };
      saveSettings(state.area, state.settings);
    },
  });
  state.composer = createComposerExtras({
    getSettings: () => state.settings,
    getChat: () => state.chat,
    activeEntry,
    listModels: () => state.entries.filter((entry) => entry.keyStored && entry.status !== "rejected"),
    onCommand: (id, args) => {
      if (id === "chat.clear" && state.chatUI) {
        state.chatUI.quickClear();
        return;
      }
      const center = window.__switchyardCenter;
      if (center && center.run) center.run(id, args);
    },
  });
  state.composer.mount();
  attachSelectionQuote(qs("#chat-log"), { onQuote: quoteIntoComposer });
  const chatSettingsButton = qs("#chat-settings-button");
  if (chatSettingsButton) {
    chatSettingsButton.addEventListener("click", () => state.chatUI.chatSettingsPanel());
  }
  state.database = await openChatDatabase();
  state.store = createChatStore({ area: state.area, database: state.database });
  state.chats = await state.store.list();
  state.snapshots = await openSnapshotStore();
  const rawChats = state.area.get(CHATS_KEY, []);
  const partition = partitionChats(rawChats, normalizeChat);
  if (partition.damaged.length) {
    showRecovery({
      damaged: partition.damaged,
      snapshotStore: state.snapshots,
      store: state.store,
      database: state.database,
      onDone: () => renderSidebar(),
    });
  } else {
    takeSnapshotNow({ force: false });
  }
  state.renderer = loadMarkdownRenderer();

  let keys = {};
  try {
    keys = await state.vault.getKeys();
  } catch (error) {
    keys = {};
  }
  state.entries = buildEntries(keys);
  state.activeId = state.area.get(ACTIVE_MODEL_KEY, null);
  state.usageReadout = createUsageReadout({ host: qs("#usage-slot") });
  state.image = createImageChat({
    area: state.area,
    vault: state.vault,
    database: state.database,
    getSettings: () => state.settings,
    saveSettings: (next) => {
      state.settings = saveSettings(state.area, next);
      if (state.tabs) state.tabs.post(TAB_EVENT.settings, {});
    },
    getChat: () => state.chat,
    ensureChat,
    persistChat,
    renderMessages,
    onModeChange: () => {
      renderModelButton();
      updateSendState();
      refreshUsageReadout();
    },
  });
  state.image.mount();
  window.addEventListener("switchyard:settings", () => {
    state.settings = loadSettings(state.area);
    renderAutoSwitch();
    renderModelButton();
    refreshUsageReadout();
  });

  showChatHint({
    area: state.area,
    getSettings: () => state.settings,
    host: qs(".chat-main"),
    onSeen: (next) => {
      state.settings = next;
    },
  });

  const params = new URLSearchParams(window.location.search);
  const isNew = params.get("new") === "1";
  const pathMatch = window.location.pathname.match(/^\/app\/chat\/([^/?#]+)/);
  const wanted = params.get("chat") || (pathMatch ? decodeURIComponent(pathMatch[1]) : null);
  const seededPrompt = params.get("prompt");
  if (seededPrompt && state.image) {
    state.image.setMode("image");
    const seeded = qs("#composer-input");
    if (seeded) {
      seeded.value = seededPrompt.slice(0, 4000);
      seeded.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  if (params.get("prompts") === "1") {
    const clean = new URL(window.location.href);
    clean.searchParams.delete("prompts");
    window.history.replaceState({}, "", clean);
    window.setTimeout(openPromptLibrary, 0);
  }
  const stored = state.area.get(ACTIVE_CHAT_KEY, null);
  const chatId = isNew ? null : wanted || stored;

  if (chatId) {
    const chat = await state.store.get(chatId);
    if (chat) {
      state.chat = chat;
      area().set(ACTIVE_CHAT_KEY, chat.id);
      document.title = t("app.title.chatNamed", { title: chat.title });
    }
  }
  if (!state.chat && !isNew) {
    state.chat = null;
  }

  paintComposerIcons();
  bindChrome();
  bindComposer();
  renderSidebar();
  renderModelButton();
  renderAutoSwitch();
  renderMessages();
  const jumpMessageId = params.get("message");
  if (jumpMessageId && state.chat) {
    const jumpIndex = state.chat.messages.findIndex((message) => message.id === jumpMessageId);
    if (jumpIndex >= 0) {
      if (state.chatUI) state.chatUI.detachScroll();
      jumpToMessageIndex(jumpIndex);
    }
  }
  refreshUsageReadout();
  setComposerState(false);
  const log = qs("#chat-log");
  if (log) {
    let frame = 0;
    log.addEventListener(
      "scroll",
      () => {
        if (log.dataset.virtual !== "true" || state.virtualBusy || frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          if (!state.virtualBusy) renderMessages();
        });
      },
      { passive: true }
    );
  }
  if (state.chatUI) state.chatUI.onChatOpened();
  if (params.get("print") === "1" && state.chatUI) {
    window.setTimeout(() => state.chatUI.printChat(), 400);
  }

  onLanguageChange(() => {
    paintComposerIcons();
    renderSidebar();
    renderModelButton();
    renderAutoSwitch();
    /* Website language only: refresh chrome (meta, actions, date labels)
       in place. Message BODIES are never re-rendered, translated or
       rebuilt here — not even while streaming — so a chat keeps the
       language it was written in. */
    refreshMessageChrome();
    refreshUsageReadout();
    updateSendState();
    if (state.chat) document.title = t("app.title.chatNamed", { title: state.chat.title });
  });

  const input = qs("#composer-input");
  if (input && usableEntries().length === 0) {
    input.setAttribute("placeholder", t("chat.composer.placeholderNoKey"));
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}

export { state, runTurn, classifyFailure, CHAT_ROLES, getProvider };
