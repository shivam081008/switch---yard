/**
 * The command palette: fuzzy search, the model step, the shortcuts dialog and
 * the global shortcut handler.
 *
 * Only commands from the registry in commands.js are shown, so the palette,
 * the shortcuts and the Help page always agree.
 */
import { setLanguage, t } from "./i18n.js";
import { clear, el } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { showToast } from "./ui/toast.js";
import { confirmAction } from "./ui/dialog.js";
import {
  COMMANDS,
  buildCommandItems,
  confirmTextFor,
  getCommand,
  matchesShortcut,
  shortcutCommands,
} from "./commands.js";
import { createJsonArea, getLocalStorage, loadSettings } from "./storage.js";
import { applyOverrides } from "./shortcuts.js";

export const RECENT_KEY = "switchyard.palette.recent";
const RECENT_LIMIT = 6;

/**
 * Small local scorer. Returns 0 for no match, a higher number for a better
 * match: exact, prefix, word start, then subsequence with gap penalties.
 */
export function fuzzyScore(query, text) {
  const needle = String(query || "").trim().toLowerCase();
  const haystack = String(text || "").toLowerCase();
  if (!needle) return 1;
  if (!haystack) return 0;
  if (haystack === needle) return 1000;
  if (haystack.startsWith(needle)) return 900 - Math.min(200, haystack.length);
  const wordStart = haystack.indexOf(` ${needle}`);
  if (wordStart >= 0) return 800 - Math.min(200, wordStart);
  let score = 0;
  let index = 0;
  let previous = -2;
  let first = -1;
  for (const character of needle) {
    const found = haystack.indexOf(character, index);
    if (found === -1) return 0;
    if (first === -1) first = found;
    score += 10;
    if (found === previous + 1) score += 8;
    const before = found === 0 ? "" : haystack[found - 1];
    if (!before || /[\s\-_/.:]/.test(before)) score += 14;
    score -= Math.min(12, found - index);
    previous = found;
    index = found + 1;
  }
  /* A long query matched letter by letter deep inside one word is usually
     noise, for example "delete" inside "switch model". Keep short queries
     free so abbreviations still work. */
  const startsWord = first === 0 || /[\s\-_/.:]/.test(haystack[first - 1]);
  if (!startsWord && needle.length > 4) return 0;
  return Math.max(1, score);
}

export function scoreCommand(item, query) {
  const label = fuzzyScore(query, item.label);
  const keywords = fuzzyScore(query, item.keywords || "");
  return Math.max(label * 2, keywords);
}

/** Rank by score, then by shorter label, then by id so the order is stable. */
export function rankCommands(items, query, recentIds = []) {
  const needle = String(query || "").trim();
  if (!needle) {
    const recent = recentIds
      .map((id) => items.find((item) => item.id === id))
      .filter(Boolean);
    const rest = items.filter((item) => !recentIds.includes(item.id));
    return [...recent, ...rest];
  }
  return items
    .map((item) => ({ item, score: scoreCommand(item, needle) }))
    .filter((entry) => entry.score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.item.label.length - right.item.label.length ||
        left.item.id.localeCompare(right.item.id)
    )
    .map((entry) => entry.item);
}

/** Split a label into matched and unmatched runs for the mark element. */
export function highlightSegments(label, query) {
  const needle = String(query || "").trim().toLowerCase();
  const text = String(label || "");
  if (!needle) return [{ text, match: false }];
  const marks = new Array(text.length).fill(false);
  let index = 0;
  for (const character of needle) {
    let found = -1;
    for (let position = index; position < text.length; position += 1) {
      if (text[position].toLowerCase() === character) {
        found = position;
        break;
      }
    }
    if (found === -1) return [{ text, match: false }];
    marks[found] = true;
    index = found + 1;
  }
  const segments = [];
  let start = 0;
  for (let position = 1; position <= text.length; position += 1) {
    if (position === text.length || marks[position] !== marks[start]) {
      segments.push({ text: text.slice(start, position), match: marks[start] });
      start = position;
    }
  }
  return segments;
}

function statusKey(status) {
  return (
    {
      "not-configured": "status.notConfigured",
      ready: "status.ready",
      rejected: "status.rejected",
      cooling: "status.cooling",
    }[status] || "status.notConfigured"
  );
}

export function readRecent(area) {
  const raw = area.get(RECENT_KEY, []);
  if (!Array.isArray(raw)) return [];
  const clean = [];
  for (const id of raw) {
    if (typeof id !== "string" || clean.includes(id)) continue;
    clean.push(id);
    if (clean.length >= RECENT_LIMIT) break;
  }
  return clean;
}

function rememberRecent(area, id) {
  const next = [id, ...readRecent(area).filter((entry) => entry !== id)].slice(0, RECENT_LIMIT);
  area.set(RECENT_KEY, next);
}

/**
 * The palette itself. getItems returns the current registry items, onRun runs
 * one, getModels and onModel drive the second step.
 */
export function createPalette({
  documentRef = document,
  getItems,
  getModels,
  onRun,
  onModel,
  area = createJsonArea(getLocalStorage()),
} = {}) {
  const doc = documentRef;
  const previousBodyOverflow = () => doc.body.style.overflow;

  let root = null;
  let input = null;
  let list = null;
  let status = null;
  let empty = null;
  let open = false;
  let mode = "commands";
  let items = [];
  let models = [];
  let visible = [];
  let activeIndex = 0;
  let previousFocus = null;

  function build() {
    if (root) return;
    input = el("input", {
      class: "palette-input",
      type: "text",
      id: "palette-input",
      role: "combobox",
      autocomplete: "off",
      spellcheck: false,
      "aria-expanded": "true",
      "aria-controls": "palette-list",
      "aria-autocomplete": "list",
      "aria-labelledby": "palette-title",
    });
    status = el("p", { class: "sr-only", id: "palette-status", role: "status", "aria-live": "polite" });
    list = el("ul", {
      class: "palette-list",
      id: "palette-list",
      role: "listbox",
      "aria-labelledby": "palette-title",
    });
    empty = el("p", { class: "palette-empty", text: t("palette.noResults") });
    empty.hidden = true;

    const searchIcon = el("span", { class: "palette-search-icon", "aria-hidden": "true" }, [
      icon("search", { size: 16 }),
    ]);
    const closeButton = el(
      "button",
      {
        class: "icon-btn palette-close",
        type: "button",
        "aria-label": t("common.close"),
        title: t("common.close"),
      },
      [icon("close", { size: 16 })]
    );
    closeButton.addEventListener("click", () => close());

    const panel = el(
      "div",
      {
        class: "palette",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "palette-title",
      },
      [
        el("h2", { class: "sr-only", id: "palette-title", text: t("palette.title") }),
        el("div", { class: "palette-search" }, [searchIcon, input, closeButton]),
        status,
        list,
        empty,
        el("p", { class: "palette-foot", text: t("palette.hint") }),
      ]
    );
    root = el("div", { class: "palette-overlay", id: "palette-overlay", hidden: true }, [panel]);
    root.addEventListener("mousedown", (event) => {
      if (event.target === root) close();
    });
    doc.body.append(root);

    input.addEventListener("input", () => {
      activeIndex = 0;
      render();
    });
    input.addEventListener("keydown", onKeydown);
    list.addEventListener("mousedown", (event) => {
      /* Keep focus in the input while a row is pressed. */
      if (event.target.closest(".palette-option")) event.preventDefault();
    });
    list.addEventListener("click", (event) => {
      const row = event.target.closest(".palette-option");
      if (!row) return;
      const index = Number(row.dataset.index);
      if (Number.isInteger(index)) {
        activeIndex = index;
        choose();
      }
    });
  }

  function announce() {
    if (!status) return;
    const count = visible.length;
    status.textContent =
      mode === "models"
        ? t("palette.results", { count: models.length })
        : t("palette.results", { count });
  }

  function optionId(index) {
    return `palette-option-${index}`;
  }

  function paintLabel(target, label) {
    for (const segment of highlightSegments(label, input ? input.value : "")) {
      if (segment.match) target.append(el("mark", { text: segment.text }));
      else target.append(doc.createTextNode(segment.text));
    }
  }

  function rowFor(item, index) {
    const selected = index === activeIndex;
    const option = el(
      "li",
      {
        class: `palette-option${selected ? " is-active" : ""}${item.enabled ? "" : " is-disabled"}`,
        id: optionId(index),
        role: "option",
        "aria-selected": String(selected),
        "aria-disabled": item.enabled ? null : "true",
        "data-index": String(index),
        "data-command": item.id,
      },
      [
        el("span", { class: "palette-option-mark", "aria-hidden": "true" }, [
          icon(item.danger ? "warn" : "chevronDown", { size: 13 }),
        ]),
        el("span", { class: "palette-option-text" }, [
          el("span", { class: "sr-only", text: `${item.groupLabel}: ` }),
          el("span", { class: "palette-option-label" }, []),
          item.enabled
            ? null
            : el("span", { class: "palette-option-reason", text: item.reason }),
        ]),
        el("span", { class: "palette-option-group", text: item.groupLabel }),
        item.shortcut ? el("kbd", { class: "palette-kbd", text: item.shortcut }) : null,
      ]
    );
    paintLabel(option.querySelector(".palette-option-label"), item.label);
    return option;
  }

  function renderModels() {
    clear(list);
    const recent = [];
    visible = [];
    for (const model of models) {
      const usable = model.keyStored && model.status !== "rejected";
      const selected = visible.length === activeIndex;
      const option = el(
        "li",
        {
          class: `palette-option${selected ? " is-active" : ""}${usable ? "" : " is-disabled"}`,
          id: optionId(visible.length),
          role: "option",
          "aria-selected": String(selected),
          "aria-disabled": usable ? null : "true",
          "data-index": String(visible.length),
        },
        [
          el("span", { class: "palette-option-text" }, [
            el("span", { class: "palette-option-label", text: model.name }),
            el("span", { class: "palette-option-reason", text: model.model || "" }),
          ]),
          el("span", { class: "palette-option-group", text: t(statusKey(model.status)) }),
        ]
      );
      recent.push(option);
      visible.push({ kind: "model", model, usable });
      list.append(option);
    }
    empty.hidden = models.length > 0;
    if (models.length === 0) empty.textContent = t("palette.models.empty");
    announce();
  }

  function render() {
    if (!root) return;
    if (mode === "models") {
      renderModels();
      return;
    }
    const query = input.value;
    const recentIds = readRecent(area);
    const ranked = rankCommands(items, query, recentIds);
    if (query.trim()) {
      const recentItems = ranked.filter((item) => recentIds.includes(item.id));
      const restItems = ranked.filter((item) => !recentIds.includes(item.id));
      visible = [...recentItems, ...restItems];
    } else {
      visible = ranked;
    }
    clear(list);
    let lastHeading = "";
    visible.forEach((item, index) => {
      const heading = !query.trim()
        ? index < recentIds.filter((id) => items.some((entry) => entry.id === id)).length
          ? t("palette.recent")
          : t("palette.all")
        : "";
      if (heading && heading !== lastHeading) {
        list.append(
          el("li", { class: "palette-heading", role: "presentation", "aria-hidden": "true" }, [
            el("span", { text: heading }),
          ])
        );
        lastHeading = heading;
      }
      list.append(rowFor(item, index));
    });
    empty.hidden = visible.length > 0;
    empty.textContent = t("palette.noResults");
    if (activeIndex >= visible.length) activeIndex = Math.max(0, visible.length - 1);
    updateActive();
    announce();
  }

  function updateActive() {
    if (!input) return;
    const rows = Array.from(list.querySelectorAll(".palette-option"));
    rows.forEach((row, index) => {
      const selected = index === activeIndex;
      row.classList.toggle("is-active", selected);
      row.setAttribute("aria-selected", String(selected));
      if (selected) row.scrollIntoView({ block: "nearest" });
    });
    const current = rows[activeIndex];
    if (current) input.setAttribute("aria-activedescendant", current.id);
    else input.removeAttribute("aria-activedescendant");
  }

  function move(delta) {
    if (!visible.length) return;
    activeIndex = (activeIndex + delta + visible.length) % visible.length;
    updateActive();
  }

  async function choose() {
    if (!visible.length) return;
    const entry = visible[activeIndex];
    if (!entry) return;
    if (mode === "models") {
      if (!entry.usable) {
        status.textContent = t("palette.disabled.key");
        return;
      }
      const model = entry.model;
      close({ restoreFocus: false });
      onModel && onModel(model);
      return;
    }
    if (!entry.enabled) {
      status.textContent = entry.reason;
      return;
    }
    close({ restoreFocus: false });
    rememberRecent(area, entry.id);
    await onRun(entry);
  }

  function onKeydown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      activeIndex = 0;
      updateActive();
    } else if (event.key === "End") {
      event.preventDefault();
      activeIndex = Math.max(0, visible.length - 1);
      updateActive();
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      /* One focusable control, so Tab stays inside the dialog. */
      event.preventDefault();
    }
  }

  function openPalette({ nextMode = "commands" } = {}) {
    build();
    previousFocus = doc.activeElement;
    mode = nextMode;
    items = getItems ? getItems() : [];
    models = nextMode === "models" && getModels ? getModels() : [];
    activeIndex = 0;
    open = true;
    root.hidden = false;
    root.classList.add("is-open");
    doc.body.classList.add("palette-open");
    if (input) {
      input.value = "";
      input.setAttribute("placeholder", t("palette.placeholder"));
    }
    render();
    if (input) {
      input.focus();
      input.select();
    }
  }

  function close({ restoreFocus = true } = {}) {
    if (!root) return;
    open = false;
    root.classList.remove("is-open");
    root.hidden = true;
    doc.body.classList.remove("palette-open");
    if (restoreFocus && previousFocus && typeof previousFocus.focus === "function") {
      previousFocus.focus();
    }
    previousFocus = null;
  }

  function refresh() {
    if (!root) return;
    const title = root.querySelector("#palette-title");
    if (title) title.textContent = t("palette.title");
    const closeButton = root.querySelector(".palette-close");
    if (closeButton) {
      closeButton.setAttribute("aria-label", t("common.close"));
      closeButton.title = t("common.close");
    }
    const foot = root.querySelector(".palette-foot");
    if (foot) foot.textContent = t("palette.hint");
    if (open) {
      items = getItems ? getItems() : [];
      render();
    }
  }

  return {
    element: () => root,
    isOpen: () => open,
    open: () => openPalette(),
    openModels: () => openPalette({ nextMode: "models" }),
    close,
    refresh,
  };
}

/** A dialog listing every shortcut, built from the registry. */
export function showShortcutsDialog(documentRef = document) {
  const doc = documentRef;
  const existing = doc.getElementById("shortcuts-dialog");
  if (existing) existing.remove();
  const rows = shortcutCommands().map((entry) =>
    el("tr", {}, [
      el("th", { scope: "row" }, [el("kbd", { text: entry.shortcut })]),
      el("td", { text: entry.label }),
    ])
  );
  rows.push(
    el("tr", {}, [
      el("th", { scope: "row" }, [el("kbd", { text: "Enter" })]),
      el("td", { text: t("chat.send.title") }),
    ]),
    el("tr", {}, [
      el("th", { scope: "row" }, [el("kbd", { text: "Escape" })]),
      el("td", { text: t("common.close") }),
    ])
  );
  const dialog = el(
    "dialog",
    { class: "dialog dialog-wide", id: "shortcuts-dialog", "aria-labelledby": "shortcuts-title" },
    [
      el("h2", { class: "dialog-title", id: "shortcuts-title", text: t("shortcuts.title") }),
      el("p", { class: "dialog-hint", text: t("shortcuts.note") }),
      el("table", { class: "shortcut-table" }, [el("tbody", {}, rows)]),
      el("div", { class: "dialog-actions" }, [
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("common.close"),
          on: { click: () => close() },
        }),
      ]),
    ]
  );
  const close = () => {
    if (typeof dialog.close === "function") dialog.close();
    dialog.remove();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  doc.body.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "open");
  const button = dialog.querySelector("button");
  if (button) button.focus();
  return dialog;
}

/**
 * Wire the palette, the shortcuts and the global key handler into one page.
 * hooks supplies the page specific actions; missing hooks hide their command.
 */
export function setupCommandCenter({ area = createJsonArea(getLocalStorage()), hooks = {}, documentRef = document } = {}) {
  const doc = documentRef;
  let palette = null;

  const context = () => ({
    area,
    hooks,
    settings: loadSettings(area),
    palette,
    saveSettings: undefined,
    navigate: (path) => window.location.assign(path),
  });

  palette = createPalette({
    documentRef: doc,
    area,
    getItems: () => buildCommandItems(context()),
    getModels: () => (hooks.listModels ? hooks.listModels() : []),
    onModel: (model) => hooks.selectModel && hooks.selectModel(model),
    onRun: async (item) => {
      const entry = getCommand(item.id);
      if (!entry) return;
      const ctx = context();
      if (entry.confirm) {
        const params = {};
        const chat = hooks.currentChat ? hooks.currentChat() : null;
        if (chat) params.title = chat.title;
        const text = confirmTextFor(entry, params);
        const accepted = await confirmAction({ ...text, danger: Boolean(entry.danger) });
        if (!accepted) return;
      }
      try {
        await entry.run(ctx);
      } catch (error) {
        showToast(t("chat.toast.saveFailed"), { kind: "warn" });
      }
    },
  });

  doc.addEventListener("keydown", (event) => {
    if (palette.isOpen()) return;
    for (const entry of applyOverrides(COMMANDS, loadSettings(area).shortcuts)) {
      if (!entry.shortcut || !matchesShortcut(event, entry.shortcut)) continue;
      const ctx = context();
      if (entry.visible && !entry.visible(ctx)) continue;
      const state = entry.enabled ? entry.enabled(ctx) : true;
      if (state === true) {
        event.preventDefault();
        entry.run(ctx);
      }
      return;
    }
  });

  /* A second page in the same tab may have changed the language. */
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState !== "visible") return;
    const settings = loadSettings(area);
    if (settings.language) setLanguage(settings.language, { area, persist: false });
    palette.refresh();
  });

  const run = async (id) => {
    const entry = getCommand(id);
    if (!entry) return false;
    const ctx = context();
    if (entry.visible && !entry.visible(ctx)) return false;
    const state = entry.enabled ? entry.enabled(ctx) : true;
    if (state !== true) return false;
    await entry.run(ctx);
    return true;
  };

  return {
    run,
    open: () => palette.open(),
    openModels: () => palette.openModels(),
    close: () => palette.close(),
    isOpen: () => palette.isOpen(),
    refresh: () => palette.refresh(),
    palette,
  };
}
