/** Chats page: search, rename, delete and export of stored conversations. */
import { initLayout } from "./ui/layout.js";
import { clear, el, formatDate, formatRelative, qs, setText } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { confirmAction, promptText } from "./ui/dialog.js";
import { icon } from "./ui/icons.js";
import {
  createChatStore,
  createJsonArea,
  exportChatAsMarkdown,
  getLocalStorage,
  loadCustomApis,
  loadSettings,
  openChatDatabase,
  parseImport,
  ImportError,
  saveSettings,
} from "./storage.js";
import { APP_CONFIG } from "./config.js";
import { createTrashStore, daysUntilPurge, UNDO_WINDOW_MS } from "./trash.js";
import { buildImportPreview, isAcceptableFile, previewText } from "./import-preview.js";
import { readStoredTheme, setTheme } from "./theme.js";
import { onLanguageChange, t } from "./i18n.js";
import { providerName, setCustomApis } from "./providers.js";
import { chatsToHtml, chatsToText, chatToText, exportFilename } from "./exports.js";
import { loadMarkdownRenderer } from "./markdown.js";
import { TAB_EVENT, createTabSync } from "./multitab.js";
import { MIN_SEARCH_QUERY, searchChats } from "./global-search.js";

function exportDialog(chat, renderChats) {
  const dialog = el("dialog", { class: "dialog", "aria-labelledby": "export-title" });
  const close = () => {
    if (typeof dialog.close === "function") dialog.close();
    dialog.remove();
  };
  const choice = async (format) => {
    close();
    await renderChats(format);
  };
  dialog.append(
    el("h2", { class: "dialog-title", id: "export-title", text: t("export.dialog.title") }),
    el("p", { class: "dialog-hint", text: t("export.includes", { format: t("export.format.html"), count: 1 }) }),
    el("div", { class: "dialog-actions" }, [
      el("button", { class: "btn btn-primary", type: "button", text: t("export.format.html"), on: { click: () => choice("html") } }),
      el("button", { class: "btn", type: "button", text: t("export.format.text"), on: { click: () => choice("text") } }),
      el("button", { class: "btn", type: "button", text: t("export.format.pdf"), on: { click: () => choice("pdf") } }),
      el("button", { class: "btn btn-quiet", type: "button", text: t("common.cancel"), on: { click: close } }),
    ])
  );
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  document.body.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "open");
  const first = dialog.querySelector("button");
  if (first) first.focus();
}

async function writeExport(chat, format) {
  if (format === "pdf") {
    window.location.assign(`/app/chat?chat=${encodeURIComponent(chat.id)}&print=1`);
    return;
  }
  if (format === "text") {
    download(exportFilename(chat, "text"), chatToText(chat, t), "text/plain");
    showToast(t("export.done"));
    return;
  }
  try {
    const renderer = await loadMarkdownRenderer();
    download(
      exportFilename(chat, "html"),
      chatsToHtml([chat], t, { render: (text) => renderer.render(text), title: chat.title }),
      "text/html"
    );
    showToast(t("export.done"));
  } catch (error) {
    showToast(t("settings.data.exportFailed"), { kind: "warn" });
  }
}

async function exportAllChats(format) {
  const chats = state.chats;
  if (format === "text") {
    download(`switchyard-chats-${new Date().toISOString().slice(0, 10)}.txt`, chatsToText(chats, t), "text/plain");
  } else if (format === "html") {
    try {
      const renderer = await loadMarkdownRenderer();
      download(
        `switchyard-chats-${new Date().toISOString().slice(0, 10)}.html`,
        chatsToHtml(chats, t, { render: (text) => renderer.render(text) }),
        "text/html"
      );
    } catch (error) {
      showToast(t("settings.data.exportFailed"), { kind: "warn" });
      return;
    }
  } else {
    showToast(t("export.printHint"));
    return;
  }
  showToast(t("export.done"));
}

const state = {
  area: null,
  store: null,
  tabs: null,
  chats: [],
  search: "",
  showArchived: false,
  trash: null,
  showTrash: false,
};

async function patchChat(chat, patch) {
  Object.assign(chat, patch);
  await state.store.save(chat);
  state.chats = await state.store.list();
  renderList();
}

async function togglePin(chat) {
  await patchChat(chat, { pinned: !chat.pinned });
  showToast(t(chat.pinned ? "chat.toast.pinned" : "chat.toast.unpinned"));
}

async function toggleArchive(chat) {
  const archived = !chat.archived;
  await patchChat(chat, { archived });
  showToast(archived ? t("chats.archivedToast") : t("chats.restoredToast"));
}

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = el("a", { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function safeFilename(title) {
  return `${title.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "chat"}.md`;
}

function renderMatches(list, term) {
  const empty = qs("#chats-empty");
  const count = qs("#chats-count");
  const visible = state.chats.filter((chat) => (state.showArchived ? true : !chat.archived));
  const results = searchChats(visible, term);
  if (count) setText(count, t("chats.search.matches", { count: results.length }));
  if (empty) empty.hidden = true;
  if (!results.length) {
    list.append(
      el("li", { class: "chats-no-matches" }, [
        el("p", { text: t("chats.search.none", { term: state.search.trim() }) }),
      ])
    );
    return;
  }
  for (const result of results) {
    const chat = state.chats.find((entry) => entry.id === result.chatId);
    if (!chat) continue;
    const href = result.messageId
      ? `/app/chat?chat=${encodeURIComponent(chat.id)}&message=${encodeURIComponent(result.messageId)}`
      : `/app/chat?chat=${encodeURIComponent(chat.id)}`;
    const snippet = el("p", { class: "chat-row-snippet" });
    snippet.append(
      document.createTextNode(result.snippet.slice(0, result.matchStart)),
      el("mark", {
        text: result.snippet.slice(result.matchStart, result.matchStart + result.matchLength),
      }),
      document.createTextNode(result.snippet.slice(result.matchStart + result.matchLength))
    );
    list.append(
      el("li", { class: "chat-row chat-row-match" }, [
        el("div", { class: "chat-row-main" }, [
          el("a", { class: "chat-row-title", href }, [el("span", { text: result.title })]),
          el("p", { class: "chat-row-meta", text: matchMeta(result, chat) }),
          snippet,
        ]),
      ])
    );
  }
}

function matchMeta(result, chat) {
  if (result.titleMatch) {
    return t("chats.meta", {
      count: chat.messages.length,
      relative: formatRelative(chat.updatedAt),
      date: formatDate(chat.createdAt),
    });
  }
  const message = chat.messages.find((entry) => entry.id === result.messageId);
  const provider = message && message.details && message.details.provider;
  const who =
    result.role === "user"
      ? t("chats.search.you")
      : provider
        ? providerName(provider)
        : t("chats.search.assistant");
  return `${who} · ${formatRelative(chat.updatedAt)}`;
}

function renderList() {
  const list = qs("#chats-list");
  const empty = qs("#chats-empty");
  const count = qs("#chats-count");
  if (!list) return;
  clear(list);
  const term = state.search.trim().toLowerCase();
  if (term.length >= MIN_SEARCH_QUERY) {
    renderMatches(list, term);
    return;
  }
  const chats = state.chats
    .filter((chat) => (state.showArchived ? true : !chat.archived))
    .filter((chat) => {
      if (!term) return true;
      if (chat.title.toLowerCase().includes(term)) return true;
      return chat.messages.some((message) => message.content.toLowerCase().includes(term));
    })
    .sort(
      (left, right) =>
        Number(right.pinned) - Number(left.pinned) || right.updatedAt - left.updatedAt
    );
  if (count) {
    setText(count, t("chats.count", { count: chats.length }));
  }
  if (empty) empty.hidden = chats.length > 0;
  for (const chat of chats) {
    const exportButton = el(
      "button",
      {
        class: "icon-btn icon-btn-sm",
        type: "button",
        "aria-label": t("chats.export.markdown", { title: chat.title }),
        title: t("chats.export.title"),
      },
      [icon("download", { size: 15 })]
    );
    exportButton.addEventListener("click", () => {
      download(safeFilename(chat.title), exportChatAsMarkdown(chat), "text/markdown");
      showToast(t("chats.export.done"));
    });

    const pinButton = el(
      "button",
      {
        class: `icon-btn icon-btn-sm${chat.pinned ? " is-pinned" : ""}`,
        type: "button",
        "aria-label": t(chat.pinned ? "chats.unpin" : "chats.pin", { title: chat.title }),
        title: t(chat.pinned ? "chats.unpinShort" : "chats.pinShort"),
        "aria-pressed": String(Boolean(chat.pinned)),
      },
      [icon("pin", { size: 15 })]
    );
    pinButton.addEventListener("click", () => togglePin(chat));

    const exportAnyButton = el(
      "button",
      {
        class: "icon-btn icon-btn-sm",
        type: "button",
        "aria-label": t("export.dialog.label", { title: chat.title }),
        title: t("export.dialog.short"),
      },
      [icon("download", { size: 15 })]
    );
    exportAnyButton.addEventListener("click", () =>
      exportDialog(chat, (format) => writeExport(chat, format))
    );

    const archiveButton = el(
      "button",
      {
        class: "icon-btn icon-btn-sm",
        type: "button",
        "aria-label": t(chat.archived ? "chats.unarchive" : "chats.archive", { title: chat.title }),
        title: t(chat.archived ? "chats.unarchiveShort" : "chats.archiveShort"),
      },
      [icon(chat.archived ? "unarchive" : "archive", { size: 15 })]
    );
    archiveButton.addEventListener("click", () => toggleArchive(chat));

    const renameButton = el(
      "button",
      {
        class: "icon-btn icon-btn-sm",
        type: "button",
        "aria-label": t("chats.rename", { title: chat.title }),
        title: t("chats.renameShort"),
      },
      [icon("edit", { size: 15 })]
    );
    renameButton.addEventListener("click", async () => {
      const nextTitle = await promptText({
        title: t("chat.rename.title"),
        label: t("chat.rename.label"),
        value: chat.title,
        confirmLabel: t("chat.rename.confirm"),
        maxLength: 200,
      });
      if (!nextTitle || !nextTitle.trim()) return;
      chat.title = nextTitle.trim().slice(0, 200);
      chat.updatedAt = Date.now();
      await state.store.save(chat);
      state.chats = await state.store.list();
      renderList();
      showToast(t("chats.renamed"));
    });

    const deleteButton = el(
      "button",
      {
        class: "icon-btn icon-btn-sm btn-danger-quiet",
        type: "button",
        "aria-label": t("chats.delete", { title: chat.title }),
        title: t("chats.deleteShort"),
      },
      [icon("trash", { size: 15 })]
    );
    deleteButton.addEventListener("click", async () => {
      const confirmed = await confirmAction({
        title: t("chats.delete.title"),
        message: t("chats.delete.message", { title: chat.title }),
        confirmLabel: t("chats.delete.confirm"),
        danger: true,
      });
      if (!confirmed) return;
      const removed = JSON.parse(JSON.stringify(chat));
      await state.store.remove(chat.id);
      const entry = state.trash.add({ kind: "chat", id: chat.id, title: chat.title, payload: removed });
      state.chats = await state.store.list();
      renderList();
      renderTrash();
      showToast(t("chats.deleted"), {
        kind: "info",
        timeout: UNDO_WINDOW_MS,
        action: {
          label: t("common.undo"),
          onSelect: async () => {
            await state.store.save(removed);
            state.trash.drop(entry.trashId);
            state.chats = await state.store.list();
            renderList();
            renderTrash();
            showToast(t("chats.restoredToast"));
          },
        },
      });
    });

    const models = Array.from(
      new Set(
        chat.messages
          .filter((message) => message.role === "assistant" && message.provider)
          .map((message) => providerName(message.provider))
      )
    );

    list.append(
      el("li", { class: "chat-row" }, [
        el("div", { class: "chat-row-main" }, [
          el(
            "a",
            { class: "chat-row-title", href: `/app/chat?chat=${encodeURIComponent(chat.id)}` },
            [
              chat.pinned ? icon("pin", { size: 11, className: "pin-mark" }) : null,
              el("span", { text: chat.title }),
            ]
          ),
          el("p", {
            class: "chat-row-meta",
            text: t("chats.meta", {
              count: chat.messages.length,
              relative: formatRelative(chat.updatedAt),
              date: formatDate(chat.createdAt),
            }),
          }),
          models.length
            ? el("div", { class: "chat-row-models" }, [
                el("span", { class: "chat-row-models-label", text: t("chats.modelsUsed") }),
                el(
                  "ul",
                  { class: "chip-row" },
                  models.map((name) => el("li", { class: "chip", text: name }))
                ),
              ])
            : null,
        ]),
        el("div", { class: "chat-row-actions" }, [
          pinButton,
          renameButton,
          exportAnyButton,
          exportButton,
          archiveButton,
          deleteButton,
        ]),
      ])
    );
  }
}

function paintIcons() {
  const search = qs("#chats-search-icon");
  if (search) search.append(icon("search", { size: 14 }));
  const plus = qs("#chats-new-icon");
  if (plus) plus.append(icon("plus", { size: 14 }));
}

function trashRow(entry) {
  const days = daysUntilPurge(entry.deletedAt);
  const restore = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("trash.restore"),
    on: {
      click: async () => {
        if (entry.kind === "chat" && entry.payload) {
          await state.store.save(entry.payload);
          state.chats = await state.store.list();
          renderList();
        } else if (entry.kind === "message" && entry.payload && entry.payload.message) {
          const chat = await state.store.get(entry.payload.chatId);
          if (chat) {
            chat.messages.splice(
              Math.min(entry.payload.index, chat.messages.length),
              0,
              entry.payload.message
            );
            await state.store.save(chat);
            state.chats = await state.store.list();
            renderList();
          }
        }
        state.trash.drop(entry.trashId);
        renderTrash();
        showToast(t("trash.restored"));
      },
    },
  });
  const remove = el("button", {
    class: "btn btn-sm btn-danger-quiet",
    type: "button",
    text: t("trash.deleteForever"),
    on: {
      click: async () => {
        const confirmed = await confirmAction({
          title: t("trash.deleteTitle"),
          message: t("trash.deleteMessage", { title: entry.title || t("trash.untitled") }),
          confirmLabel: t("trash.deleteForever"),
          danger: true,
        });
        if (!confirmed) return;
        state.trash.drop(entry.trashId);
        renderTrash();
      },
    },
  });
  return el("li", { class: "trash-row" }, [
    el("div", { class: "trash-text" }, [
      el("strong", { text: entry.title || t("trash.untitled") }),
      el("span", {
        class: "trash-meta",
        text: t(entry.kind === "message" ? "trash.messageMeta" : "trash.chatMeta", {
          days,
          date: formatDate(entry.deletedAt),
        }),
      }),
    ]),
    el("div", { class: "trash-actions" }, [restore, remove]),
  ]);
}

function renderTrash() {
  const section = qs("#trash-section");
  if (!section || !state.trash) return;
  const list = qs("#trash-list", section);
  const empty = qs("#trash-empty", section);
  const count = qs("#trash-count", section);
  clear(list);
  const entries = state.trash.list();
  for (const entry of entries) list.append(trashRow(entry));
  empty.hidden = entries.length > 0;
  if (count) setText(count, t("trash.count", { count: entries.length }));
  section.hidden = !state.showTrash && entries.length === 0;
}

function ensureTrashSection() {
  const main = qs("main");
  if (!main) return;
  let section = qs("#trash-section");
  if (!section) {
    section = el("section", { class: "card trash-card", id: "trash-section", hidden: true }, [
      el("div", { class: "panel-head" }, [
        el("div", {}, [
          el("h2", { text: t("trash.title") }),
          el("p", { class: "muted", text: t("trash.note"), id: "trash-count" }),
        ]),
        el("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("trash.close"),
          on: {
            click: () => {
              state.showTrash = false;
              section.hidden = true;
              window.history.replaceState({}, "", "/chats");
            },
          },
        }),
      ]),
      el("p", { class: "muted", id: "trash-empty", text: t("trash.empty") }),
      el("ul", { class: "trash-list", id: "trash-list" }),
    ]);
    main.append(section);
  }
  let toggle = qs("#trash-toggle");
  if (!toggle) {
    const head = qs(".page-head");
    if (!head) return;
    toggle = el("button", {
      class: "btn btn-sm",
      type: "button",
      id: "trash-toggle",
      text: t("trash.open"),
      on: {
        click: () => {
          state.showTrash = true;
          section.hidden = false;
          renderTrash();
          const heading = section.querySelector("h2");
          if (heading) {
            heading.tabIndex = -1;
            heading.focus();
          }
        },
      },
    });
    head.append(el("div", { class: "page-actions" }, [toggle]));
  }
}

function bindDropImport() {
  const main = qs("main");
  if (!main) return;
  let depth = 0;
  const zone = el("div", { class: "drop-zone", id: "drop-zone", hidden: true }, [
    el("p", { text: t("import.drop") }),
  ]);
  main.append(zone);
  main.addEventListener("dragenter", (event) => {
    event.preventDefault();
    depth += 1;
    zone.hidden = false;
  });
  main.addEventListener("dragover", (event) => event.preventDefault());
  main.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) zone.hidden = true;
  });
  main.addEventListener("drop", async (event) => {
    event.preventDefault();
    depth = 0;
    zone.hidden = true;
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    const check = isAcceptableFile(file, { maxBytes: APP_CONFIG.maxImportBytes });
    if (!check.ok) {
      showToast(t(check.reason === "size" ? "settings.data.importTooBig" : "import.wrongType"), { kind: "warn" });
      return;
    }
    try {
      const text = await file.text();
      const { chats } = parseImport(text);
      const preview = buildImportPreview(chats);
      const lines = [previewText(preview, t)];
      for (const title of preview.titles.slice(0, 8)) {
        lines.push(`- ${title.title} (${title.messages})`);
      }
      if (preview.titles.length > 8) lines.push(t("import.more", { count: preview.titles.length - 8 }));
      const confirmed = await confirmAction({
        title: t("import.previewTitle"),
        message: lines.join("\n"),
        confirmLabel: t("import.merge"),
        cancelLabel: t("common.cancel"),
      });
      if (!confirmed) return;
      const count = await state.store.importMany(chats);
      state.chats = await state.store.list();
      renderList();
      showToast(t("settings.data.imported", { count }));
    } catch (error) {
      showToast(
        error instanceof ImportError ? error.message : t("settings.data.importFailed"),
        { kind: "warn" }
      );
    }
  });
}

async function init() {
  state.area = createJsonArea(getLocalStorage());
  initLayout({ area: state.area, hooks: { getStore: () => state.store } });
  paintIcons();
  const settings = loadSettings(state.area);
  const storedTheme = readStoredTheme(state.area);
  settings.theme = ["light", "dark", "contrast", "system"].includes(storedTheme)
    ? storedTheme
    : settings.theme;
  saveSettings(state.area, settings);
  setTheme(settings.theme, { persist: true });
  setCustomApis(loadCustomApis(state.area));
  const database = await openChatDatabase();
  state.store = createChatStore({ area: state.area, database });
  state.tabs = createTabSync({
    onEvent: async (event) => {
      if (!event || !event.type) return;
      if (event.type === TAB_EVENT.deleted) {
        window.location.reload();
        return;
      }
      if (event.type === TAB_EVENT.settings) {
        const settings = loadSettings(state.area);
        setTheme(settings.theme, { persist: false });
      }
      state.chats = await state.store.list();
      renderList();
      renderTrash();
    },
  });
  const announceChats = () => state.tabs && state.tabs.post(TAB_EVENT.chats, {});
  for (const method of ["save", "remove", "importMany"]) {
    const original = state.store[method].bind(state.store);
    state.store[method] = async (...args) => {
      const result = await original(...args);
      announceChats();
      return result;
    };
  }
  state.chats = await state.store.list();
  renderList();
  state.trash = createTrashStore(state.area);
  for (const method of ["add", "drop", "clear"]) {
    const original = state.trash[method].bind(state.trash);
    state.trash[method] = (...args) => {
      const result = original(...args);
      if (state.tabs) state.tabs.post(TAB_EVENT.trash, {});
      return result;
    };
  }
  state.trash.list();
  ensureTrashSection();
  state.showTrash = window.location.hash === "#trash";
  renderTrash();
  bindDropImport();

  const search = qs("#chats-search");
  if (search) {
    search.addEventListener("input", () => {
      state.search = search.value;
      renderList();
    });
    const params = new URLSearchParams(window.location.search);
    const preset = params.get("q");
    if (preset) {
      search.value = preset;
      state.search = preset;
      renderList();
    }
    if (params.get("search") === "1") search.focus();
  }
  const newButton = qs("#chats-new");
  if (newButton) newButton.addEventListener("click", () => window.location.assign("/app/chat?new=1"));
  const head = qs(".page-head");
  if (head) {
    const allButton = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("export.allHtml"),
    });
    allButton.addEventListener("click", () => exportAllChats("html"));
    const allText = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("export.allText"),
    });
    allText.addEventListener("click", () => exportAllChats("text"));
    head.append(el("div", { class: "page-actions" }, [allButton, allText]));
  }

  const archivedInput = qs("#chats-archived");
  if (archivedInput) {
    archivedInput.addEventListener("change", () => {
      state.showArchived = archivedInput.checked;
      renderList();
    });
  }

  onLanguageChange(() => {
    paintIcons();
    renderList();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
