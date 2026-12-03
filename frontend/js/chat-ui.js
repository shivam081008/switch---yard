/**
 * Chat page experience layer.
 *
 * Keeps the behaviours that sit around the conversation in one place: draft
 * autosave, smart scrolling, the message menu, code block tools, chat settings
 * and presets, quick clear, the auto-lock overlay, connection banners, example
 * prompts and the background tab title.
 */
import { el, clear, qs, copyToClipboard } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { showToast } from "./ui/toast.js";
import { openMenu } from "./ui/menu.js";
import { confirmAction, promptText, closeDialog } from "./ui/dialog.js";
import { createDraftStore, debounce, NEW_CHAT_DRAFT } from "./drafts.js";
import { createSmartScroll } from "./scroll.js";
import { createConnectionMonitor, bannerFor, sendBlockedReason } from "./connection.js";
import { createAutoLock, LOCK_TIMEOUTS, trackActivity } from "./autolock.js";
import { createTabTitle } from "./tabtitle.js";
import { createTrashStore, UNDO_WINDOW_MS } from "./trash.js";
import { recordError } from "./diagnostics.js";
import {
  allPresets,
  applyPreset,
  loadPresets,
  savePresets,
  validatePreset,
  MAX_PRESET_NAME,
  MAX_PRESET_PROMPT,
} from "./presets.js";
import {
  addLineNumbers,
  codeText,
  clearLineNumbers,
  downloadName,
  normalizeLanguage,
  readCodePreferences,
  saveCodePreferences,
} from "./codeblocks.js";
import { hasBranches } from "./branches.js";
import { t } from "./i18n.js";

const EXAMPLE_KEYS = ["example.one", "example.two", "example.three", "example.four"];

export function createChatUI(options) {
  const {
    area,
    sessionArea,
    vault,
    getChat,
    getSettings,
    saveSettings,
    persist,
    renderMessages,
    runTurn,
    activeEntry,
    selectEntry,
    hasKey,
    isStreaming,
    onNavigate,
    iconName = "more",
  } = options;
  const draftStore = createDraftStore(area);
  const trashStore = createTrashStore(area);
  const draftSave = debounce((value) => {
    const chat = getChat();
    const key = chat ? chat.id : NEW_CHAT_DRAFT;
    draftStore.set(key, value);
  }, 500);
  let tabTitle = null;
  let lock = null;
  let connection = null;
  let smartScroll = null;
  let printing = false;
  let lastChatId = null;
  let quickOverlay = null;
  let lockOverlay = null;
  let draftRestored = false;

  const composer = () => qs("#composer-input");
  const settings = () => getSettings();
  const baseTitle = () => {
    const chat = getChat();
    return chat ? t("app.title.chatNamed", { title: chat.title }) : t("app.title.chat");
  };

  /* ----- banners ----- */
  const bannerHost = el("div", { class: "connection-banners", id: "connection-banners" });
  document.body.prepend(bannerHost);

  function paintBanner() {
    clear(bannerHost);
    const banner = connection ? bannerFor(connection.state(), t) : null;
    if (!banner) return;
    const node = el("div", { class: `banner banner-${banner.kind}`, role: "status" }, [
      el("p", { class: "banner-text", text: banner.text }),
      el("button", {
        class: "btn btn-sm btn-quiet",
        type: "button",
        text: t("connection.dismiss"),
        on: {
          click: () => {
            connection.dismiss();
            paintBanner();
          },
        },
      }),
    ]);
    bannerHost.append(node);
  }

  connection = createConnectionMonitor({
    onChange: () => {
      paintBanner();
      updateSendState();
    },
  });
  paintBanner();

  function updateSendState() {
    const send = qs("#send-button");
    const input = composer();
    if (!send || !input) return;
    const reason = sendBlockedReason({
      online: connection ? connection.isOnline() : true,
      hasText: Boolean(input.value.trim()),
      hasModel: Boolean(activeEntry()),
      streaming: Boolean(isStreaming()),
    });
    send.disabled = Boolean(reason);
    if (reason === "offline") {
      send.title = t("connection.sendOffline");
      send.setAttribute("aria-label", t("connection.sendOffline"));
    } else if (reason === "noModel") {
      send.title = t("chat.send.noModel");
    }
  }

  /* ----- smart scroll ----- */
  const log = qs("#chat-log");
  const jumpButton = el(
    "button",
    {
      class: "jump-latest",
      type: "button",
      id: "jump-latest",
      hidden: true,
      text: t("chat.jump.latest"),
    },
    []
  );
  jumpButton.addEventListener("click", () => {
    if (smartScroll) smartScroll.scrollToBottom();
    jumpButton.hidden = true;
  });
  const main = qs(".chat-main");
  if (main) main.append(jumpButton);

  smartScroll = createSmartScroll({
    container: log,
    onState: ({ following, unread }) => {
      if (!jumpButton) return;
      jumpButton.hidden = following || unread === 0;
      jumpButton.textContent = unread
        ? t("chat.jump.unread", { count: unread })
        : t("chat.jump.latest");
    },
  });
  if (log) {
    log.addEventListener("scroll", () => smartScroll.scrolled(), { passive: true });
  }

  function fileNameFor(language, index) {
    return downloadName(language, index);
  }

  /* ----- code blocks ----- */
  function decorateCode(container) {
    if (!container) return;
    const prefs = readCodePreferences(area);
    let index = 0;
    for (const pre of container.querySelectorAll("pre")) {
      if (pre.dataset.toolsReady) continue;
      const code = pre.querySelector("code");
      if (!code) continue;
      index += 1;
      pre.dataset.toolsReady = "true";
      const language = normalizeLanguage(
        (code.className.match(/language-([\w+#.-]+)/) || [])[1] || ""
      );
      const wrapper = el("div", { class: "code-block" });
      const head = el("div", { class: "code-head" }, [
        el("span", { class: "code-language", text: language || t("code.plain") }),
      ]);
      const tools = el("div", { class: "code-tools" });
      const wrapButton = el("button", {
        class: "btn btn-sm btn-quiet",
        type: "button",
        "aria-pressed": String(prefs.wrap),
        text: t("code.wrap"),
      });
      const numbersButton = el("button", {
        class: "btn btn-sm btn-quiet",
        type: "button",
        "aria-pressed": String(prefs.lineNumbers),
        text: t("code.numbers"),
      });
      const copyButton = el("button", {
        class: "btn btn-sm btn-quiet",
        type: "button",
        text: t("common.copy"),
      });
      const downloadButton = el("button", {
        class: "btn btn-sm btn-quiet",
        type: "button",
        text: t("code.download"),
      });
      const applyPrefs = () => {
        const next = readCodePreferences(area);
        pre.classList.toggle("is-wrapped", next.wrap);
        wrapButton.setAttribute("aria-pressed", String(next.wrap));
        if (next.lineNumbers) addLineNumbers(code);
        else clearLineNumbers(code);
        numbersButton.setAttribute("aria-pressed", String(next.lineNumbers));
      };
      wrapButton.addEventListener("click", () => {
        const next = readCodePreferences(area);
        saveCodePreferences(area, { ...next, wrap: !next.wrap });
        applyPrefs();
      });
      numbersButton.addEventListener("click", () => {
        const next = readCodePreferences(area);
        saveCodePreferences(area, { ...next, lineNumbers: !next.lineNumbers });
        applyPrefs();
      });
      copyButton.addEventListener("click", async () => {
        const copied = await copyToClipboard(codeText(code));
        showToast(copied ? t("chat.toast.codeCopied") : t("chat.toast.copyBlocked"), {
          kind: copied ? "info" : "warn",
        });
      });
      downloadButton.addEventListener("click", () => {
        const blob = new Blob([codeText(code)], { type: "text/plain" });
        const url = URL.createObjectURL(blob);
        const link = el("a", { href: url, download: fileNameFor(language, index) });
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      tools.append(wrapButton, numbersButton, copyButton, downloadButton);
      head.append(tools);
      pre.replaceWith(wrapper);
      wrapper.append(head, pre);
      applyPrefs();
    }
  }

  /* ----- message menu ----- */
  function versionControls(message) {
    if (!hasBranches(message)) return null;
    const label = el("span", {
      class: "version-label",
      text: t("message.version", {
        current: message.versionIndex + 1,
        total: message.versions.length,
      }),
    });
    const previous = el("button", {
      class: "btn btn-sm btn-quiet",
      type: "button",
      text: t("message.versionPrevious"),
      disabled: message.versionIndex <= 0,
      on: { click: () => options.selectVersion(message, -1) },
    });
    const next = el("button", {
      class: "btn btn-sm btn-quiet",
      type: "button",
      text: t("message.versionNext"),
      disabled: message.versionIndex >= message.versions.length - 1,
      on: { click: () => options.selectVersion(message, 1) },
    });
    return el("div", { class: "version-control" }, [previous, label, next]);
  }

  function messageMenu(message) {
    const chat = getChat();
    const role = message.role;
    const items = [];
    if (role !== "system-note") {
      items.push({
        label: t("message.copy"),
        icon: "copy",
        onSelect: async () => {
          const copied = await copyToClipboard(message.content);
          showToast(copied ? t("chat.toast.copied") : t("chat.toast.copyBlocked"), {
            kind: copied ? "info" : "warn",
          });
        },
      });
      items.push({
        label: t("message.copyMarkdown"),
        icon: "copy",
        onSelect: async () => {
          const text =
            role === "assistant" && message.provider
              ? `## ${message.provider} / ${message.model || ""}\n\n${message.content}`
              : message.content;
          const copied = await copyToClipboard(text);
          showToast(copied ? t("chat.toast.copied") : t("chat.toast.copyBlocked"), {
            kind: copied ? "info" : "warn",
          });
        },
      });
      items.push({
        label: t("message.quote"),
        icon: "edit",
        onSelect: () => options.quote(message.content),
      });
    }
    if (role === "user") {
      items.push({
        label: t("message.edit"),
        icon: "edit",
        onSelect: () => options.editMessage(message),
      });
    }
    if (role === "assistant") {
      items.push({
        label: t("message.regenerate"),
        icon: "refresh",
        onSelect: () => options.regenerate(message),
      });
    }
    if (role !== "system-note") {
      items.push({
        label: t("message.delete"),
        icon: "trash",
        danger: true,
        onSelect: () => options.deleteMessage(chat, message),
      });
    }
    const button = el(
      "button",
      {
        class: "icon-btn icon-btn-sm message-menu",
        type: "button",
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "aria-label": t("message.menu"),
        title: t("message.menu"),
      },
      [icon(iconName, { size: 15 })]
    );
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openMenu(button, items);
    });
    return button;
  }

  function decorateMessages() {
    const chat = getChat();
    if (!chat) return;
    for (const node of log ? log.querySelectorAll(".message") : []) {
      if (node.dataset.decorated) continue;
      const id = node.getAttribute("data-message-id");
      const message = chat.messages.find((entry) => entry.id === id);
      if (!message) continue;
      node.dataset.decorated = "true";
      const head = node.querySelector(".message-meta");
      const actions = node.querySelector(".message-actions");
      const menuHost = actions || head || node;
      menuHost.append(messageMenu(message));
      const versions = versionControls(message);
      if (versions) node.append(versions);
      decorateCode(node.querySelector(".markdown"));
    }
  }

  /* ----- drafts ----- */
  function draftKey() {
    const chat = getChat();
    return chat ? chat.id : NEW_CHAT_DRAFT;
  }

  function restoreDraft() {
    const input = composer();
    if (!input) return;
    const chat = getChat();
    if (chat && lastChatId !== chat.id) {
      lastChatId = chat.id;
      const stored = draftStore.get(chat.id);
      if (stored) {
        input.value = stored;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        draftRestored = true;
      }
    } else if (!chat && !draftRestored) {
      const stored = draftStore.get(NEW_CHAT_DRAFT);
      if (stored) {
        input.value = stored;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    if (!chat) lastChatId = NEW_CHAT_DRAFT;
  }

  function cleared() {
    const input = composer();
    if (input) {
      draftStore.clear(draftKey());
      draftSave.cancel();
    }
    draftRestored = false;
    if (getChat()) draftStore.clear(getChat().id);
  }

  if (composer()) {
    composer().addEventListener("input", () => {
      draftSave(composer().value);
      updateSendState();
    });
    window.addEventListener("beforeunload", () => draftSave.flush());
  }

  /* ----- print ----- */
  function printChat() {
    printing = true;
    document.body.classList.add("is-printing");
    options.renderAll();
    window.setTimeout(() => {
      window.print();
      printing = false;
      document.body.classList.remove("is-printing");
      options.renderAll();
    }, 50);
  }
  window.addEventListener("afterprint", () => {
    printing = false;
    document.body.classList.remove("is-printing");
    options.renderAll();
  });

  /* ----- quick clear ----- */
  function hideConversation() {
    const node = el(
      "div",
      { class: "quick-clear", id: "quick-clear", role: "dialog", "aria-modal": "true", "aria-labelledby": "quick-clear-title" },
      [
        el("div", { class: "quick-clear-card" }, [
          el("h2", { id: "quick-clear-title", class: "quick-clear-title", text: t("quickClear.title") }),
          el("p", { class: "quick-clear-text", text: t("quickClear.text") }),
          el("button", {
            class: "btn btn-primary",
            type: "button",
            text: t("quickClear.reveal"),
            on: {
              click: () => {
                node.remove();
                quickOverlay = null;
                document.querySelector("main").removeAttribute("inert");
                const target = composer();
                if (target) target.focus();
              },
            },
          }),
        ]),
      ]
    );
    document.body.append(node);
    quickOverlay = node;
    document.querySelector("main").setAttribute("inert", "");
    const first = node.querySelector("button");
    if (first) first.focus();
  }

  function quickClear({ fromOtherTab = false } = {}) {
    if (quickOverlay) return;
    try {
      vault.lock();
    } catch (error) {
      /* the overlay still covers the screen */
    }
    hideConversation();
    showToast(t("quickClear.locked"), { kind: "warn" });
    if (!fromOtherTab && options.onGlobalEvent) options.onGlobalEvent("cleared");
  }

  /** Lock or clear requested by another tab. */
  function applyExternal(type) {
    if (type === "cleared") {
      quickClear({ fromOtherTab: true });
      return;
    }
    if (type === "lock" && settings().keyStorageMode === "passphrase") {
      vault.lock();
      options.onLocked && options.onLocked();
      showLock({ fromOtherTab: true });
    }
  }

  /* ----- lock overlay ----- */
  function showLock({ fromOtherTab = false } = {}) {
    if (lockOverlay) return;
    const input = el("input", {
      class: "input",
      type: "password",
      id: "lock-passphrase",
      autocomplete: "current-password",
      maxlength: 200,
    });
    const status = el("p", { class: "field-hint", role: "status" });
    const dialog = el("dialog", { class: "dialog", id: "lock-dialog", "aria-labelledby": "lock-title" }, [
      el("h2", { class: "dialog-title", id: "lock-title", text: t("lock.title") }),
      el("p", { class: "muted", text: t("lock.text") }),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "lock-passphrase", text: t("lock.passphrase") }),
        input,
      ]),
      status,
      el("div", { class: "dialog-actions" }, [
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("lock.unlock"),
          on: {
            click: async () => {
              try {
                await vault.unlock(input.value);
                closeDialog(dialog);
                dialog.remove();
                lockOverlay = null;
                if (lock) lock.unlock();
                options.onUnlocked();
                showToast(t("lock.unlocked"));
              } catch (error) {
                status.textContent = t("lock.wrong");
              }
            },
          },
        }),
        el("a", { class: "btn", href: "/settings#data-privacy", text: t("lock.settings") }),
      ]),
    ]);
    document.body.append(dialog);
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "open");
    lockOverlay = dialog;
    input.focus();
  }

  function lockNow() {
    if (settings().keyStorageMode !== "passphrase") {
      showToast(t("lock.notPassphrase"), { kind: "warn" });
      return;
    }
    if (isStreaming()) {
      showToast(t("lock.streaming"), { kind: "warn" });
      return;
    }
    vault.lock();
    options.onLocked();
    showLock();
    if (options.onGlobalEvent) options.onGlobalEvent("lock");
  }

  /* ----- auto lock ----- */
  function buildLock() {
    if (lock) lock.stop();
    const current = settings();
    lock = createAutoLock({
      timeoutMinutes: current.autoLockMinutes,
      enabled: current.keyStorageMode === "passphrase",
      isStreaming: () => Boolean(isStreaming()),
      onLock: () => {
        vault.lock();
        options.onLocked();
        showLock();
      },
    });
  }
  buildLock();
  const stopActivity = trackActivity(document, () => {
    if (lock && !lock.isLocked()) lock.activity();
  });

  /* ----- chat settings and presets ----- */
  function presetRow(preset, { onApply, onEdit, onDelete }) {
    return el("li", { class: "preset-row" }, [
      el("div", { class: "preset-text" }, [
        el("strong", { text: preset.name }),
        el("span", { class: "preset-prompt", text: preset.prompt.slice(0, 160) }),
      ]),
      el("div", { class: "preset-actions" }, [
        el("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("preset.apply"),
          on: { click: () => onApply(preset) },
        }),
        preset.starter
          ? null
          : el("button", {
              class: "btn btn-sm btn-quiet",
              type: "button",
              text: t("preset.edit"),
              on: { click: () => onEdit(preset) },
            }),
        preset.starter
          ? null
          : el("button", {
              class: "btn btn-sm btn-quiet btn-danger-quiet",
              type: "button",
              text: t("preset.delete"),
              on: { click: () => onDelete(preset) },
            }),
      ]),
    ]);
  }

  async function openPresetDialog({ preset = null, onSaved }) {
    const nameInput = el("input", {
      class: "input",
      type: "text",
      id: "preset-name",
      maxlength: MAX_PRESET_NAME,
      value: preset ? preset.name : "",
    });
    const promptInput = el("textarea", {
      class: "input textarea",
      id: "preset-prompt",
      rows: 5,
      maxlength: MAX_PRESET_PROMPT,
      value: preset ? preset.prompt : "",
    });
    const status = el("p", { class: "field-hint", role: "status" });
    const dialog = el("dialog", { class: "dialog dialog-wide", id: "preset-dialog", "aria-labelledby": "preset-title" }, [
      el("h2", { class: "dialog-title", id: "preset-title", text: preset ? t("preset.editTitle") : t("preset.createTitle") }),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "preset-name", text: t("preset.name") }),
        nameInput,
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "preset-prompt", text: t("preset.prompt") }),
        promptInput,
      ]),
      status,
      el("div", { class: "dialog-actions" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: t("common.cancel"),
          on: {
            click: () => {
              closeDialog(dialog);
              dialog.remove();
            },
          },
        }),
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("common.save"),
          on: {
            click: () => {
              const result = validatePreset({ name: nameInput.value, prompt: promptInput.value });
              if (!result.ok) {
                status.textContent = t(`preset.invalid.${result.reason}`);
                return;
              }
              const list = loadPresets(area).filter((entry) => !preset || entry.id !== preset.id);
              list.push({ id: preset ? preset.id : undefined, ...result.preset });
              savePresets(area, list);
              closeDialog(dialog);
              dialog.remove();
              showToast(t("preset.saved"));
              onSaved();
            },
          },
        }),
      ]),
    ]);
    document.body.append(dialog);
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "open");
    nameInput.focus();
  }

  function chatSettingsPanel() {
    const chat = getChat();
    if (!chat) {
      showToast(t("chat.settings.noChat"), { kind: "warn" });
      return;
    }
    const promptInput = el("textarea", {
      class: "input textarea",
      id: "chat-system-prompt",
      rows: 4,
      maxlength: 4000,
      value: chat.systemPrompt || "",
      placeholder: t("chat.settings.promptPlaceholder"),
    });
    const modelSelect = el("select", { class: "input", id: "chat-preferred-model" }, [
      el("option", { value: "", text: t("chat.settings.modelDefault") }),
      ...options
        .modelChoices()
        .map((entry) => el("option", { value: entry.providerId, text: `${entry.name} / ${entry.model}` })),
    ]);
    modelSelect.value = chat.preferredModel || "";
    const presetHost = el("ul", { class: "preset-list" });
    const dialog = el("dialog", { class: "dialog dialog-wide", id: "chat-settings-dialog", "aria-labelledby": "chat-settings-title" }, [
      el("h2", { class: "dialog-title", id: "chat-settings-title", text: t("chat.settings.title") }),
      el("p", { class: "muted", text: t("chat.settings.note") }),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "chat-system-prompt", text: t("chat.settings.prompt") }),
        promptInput,
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "chat-preferred-model", text: t("chat.settings.model") }),
        modelSelect,
      ]),
      el("div", { class: "preset-head" }, [
        el("h3", { class: "preset-title", text: t("preset.title") }),
        el("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("preset.create"),
          on: { click: () => openPresetDialog({ onSaved: paintPresets }) },
        }),
      ]),
      presetHost,
      el("div", { class: "dialog-actions" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: t("common.close"),
          on: { click: () => closeDialog(dialog) },
        }),
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("common.save"),
          on: {
            click: async () => {
              chat.systemPrompt = promptInput.value.trim().slice(0, 4000);
              chat.preferredModel = modelSelect.value;
              chat.updatedAt = Date.now();
              await persist();
              closeDialog(dialog);
              showToast(t("chat.settings.saved"));
            },
          },
        }),
      ]),
    ]);
    function paintPresets() {
      clear(presetHost);
      for (const preset of allPresets(area, t)) {
        presetHost.append(
          presetRow(preset, {
            onApply: async (entry) => {
              applyPreset(chat, entry);
              promptInput.value = entry.prompt;
              await persist();
              showToast(t("preset.applied", { name: entry.name }));
            },
            onEdit: (entry) => openPresetDialog({ preset: entry, onSaved: paintPresets }),
            onDelete: async (entry) => {
              const confirmed = await confirmAction({
                title: t("preset.deleteTitle"),
                message: t("preset.deleteMessage", { name: entry.name }),
                confirmLabel: t("preset.delete"),
                danger: true,
              });
              if (!confirmed) return;
              savePresets(
                area,
                loadPresets(area).filter((item) => item.id !== entry.id)
              );
              paintPresets();
            },
          })
        );
      }
    }
    paintPresets();
    document.body.append(dialog);
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "open");
    promptInput.focus();
  }

  /* ----- example prompts ----- */
  function paintExamples() {
    const empty = qs("#empty-state");
    if (!empty || empty.hidden) return;
    if (empty.dataset.examples === "true") return;
    const input = composer();
    if (!input) return;
    empty.dataset.examples = "true";
    const list = el("div", { class: "example-grid" }, [
      el("h2", { class: "example-title", text: t("example.title") }),
    ]);
    for (const key of EXAMPLE_KEYS) {
      const button = el("button", {
        class: "example-card",
        type: "button",
        text: t(key),
      });
      button.addEventListener("click", () => {
        input.value = t(key);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      });
      list.append(button);
    }
    empty.append(list);
  }

  /* ----- tab title ----- */
  function buildTabTitle() {
    if (tabTitle) tabTitle.destroy();
    tabTitle = createTabTitle({
      documentRef: document,
      baseTitle: baseTitle(),
      enabled: settings().tabTitleStatus !== false,
      t,
    });
  }
  buildTabTitle();

  function afterRender() {
    decorateMessages();
    paintExamples();
    if (smartScroll) smartScroll.afterRender({ keepAnchor: true });
    if (tabTitle) tabTitle.setBaseTitle(baseTitle());
  }

  function onStreamStart(entry) {
    if (tabTitle) tabTitle.setStatus("replying");
    const current = getChat();
    if (current) draftStore.clear(current.id);
  }

  function onStreamEnd({ ok = true } = {}) {
    if (tabTitle) tabTitle.setStatus(ok ? "ready" : "failed");
    if (lock) lock.streamFinished();
    if (!ok) recordError(area, "network");
  }

  function onChatOpened() {
    lastChatId = null;
    draftRestored = false;
    restoreDraft();
    if (tabTitle) tabTitle.setBaseTitle(baseTitle());
  }

  function refreshSettings() {
    buildLock();
    if (tabTitle) tabTitle.setEnabled(settings().tabTitleStatus !== false);
    updateSendState();
  }

  return {
    draftStore,
    trashStore,
    applyExternal,
    afterRender,
    onStreamStart,
    onStreamEnd,
    onChatOpened,
    restoreDraft,
    cleared,
    updateSendState,
    quickClear,
    lockNow,
    showUnlock: () => showLock(),
    detachScroll: () => smartScroll && smartScroll.detach(),
    printChat,
    chatSettingsPanel,
    refreshSettings,
    decorateCode,
    isPrinting: () => printing,
    destroy() {
      draftSave.cancel();
      stopActivity();
      if (connection) connection.stop();
      if (lock) lock.stop();
      if (tabTitle) tabTitle.destroy();
    },
  };
}
