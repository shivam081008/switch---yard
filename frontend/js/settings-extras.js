/**
 * Extra Settings sections: search, accent colour, readable font, tab title,
 * auto-lock, the high contrast choice and shortcut remapping.
 *
 * They are mounted into the existing tabs so the page keeps one layout.
 */
import { clear, el, qs, qsa } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { t } from "./i18n.js";
import { setTheme } from "./theme.js";
import { ACCENTS, applyAccent, applyDyslexiaFont, normalizeAccent } from "./appearance.js";
import { LOCK_TIMEOUTS, normalizeLockMinutes } from "./autolock.js";
import { SETTINGS_INDEX, searchSettings } from "./settings-search.js";
import {
  applyOverrides,
  findConflict,
  formatShortcut,
  setOverride,
  shortcutFromEvent,
} from "./shortcuts.js";
import { COMMANDS, commandLabel } from "./commands.js";

export function mountSettingsExtras({ area, vault, getSettings, update, renderStorageMode }) {
  mountSearch({ getSettings, update });
  mountAppearance({ getSettings, update });
  mountAutoLock({ vault, getSettings, update, renderStorageMode });
  mountShortcuts({ getSettings, update });
}

function panelFor(tab) {
  return qs(`#panel-${tab}`);
}

function activate(name) {
  const tab = qs(`.tab[data-tab="${name}"]`);
  if (tab) tab.click();
}

function focusTarget(entry) {
  const panel = panelFor(entry.tab);
  if (!panel) return;
  const direct = qs(`#${entry.id}`, panel);
  if (direct) {
    direct.scrollIntoView({ block: "center" });
    if (typeof direct.focus === "function") direct.focus();
    return;
  }
  const first = panel.querySelector("input, select, textarea, button, a[href]");
  if (first) {
    first.scrollIntoView({ block: "center" });
    first.focus();
  }
}

function mountSearch({ getSettings, update }) {
  const head = qs(".page-head");
  if (!head) return;
  const input = el("input", {
    class: "input input-search",
    type: "search",
    id: "settings-search",
    autocomplete: "off",
    placeholder: t("settings.search.placeholder"),
    "aria-label": t("settings.search.placeholder"),
    "aria-controls": "settings-search-results",
  });
  const status = el("p", { class: "field-hint", id: "settings-search-status", role: "status" });
  const results = el("ul", { class: "settings-search-results", id: "settings-search-results" });
  let items = [];
  const paint = () => {
    clear(results);
    const term = input.value.trim();
    if (!term) {
      results.hidden = true;
      status.textContent = "";
      items = [];
      return;
    }
    items = searchSettings(term, { t });
    results.hidden = false;
    status.textContent = t("settings.search.count", { count: items.length });
    for (const entry of items.slice(0, 8)) {
      const button = el("button", {
        class: "settings-search-result",
        type: "button",
        text: t(entry.labelKey),
      });
      button.addEventListener("click", () => {
        activate(entry.tab);
        focusTarget(entry);
      });
      results.append(el("li", {}, [button]));
    }
  };
  input.addEventListener("input", paint);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && items.length) {
      event.preventDefault();
      const first = items[0];
      activate(first.tab);
      focusTarget(first);
    }
    if (event.key === "Escape") {
      input.value = "";
      paint();
    }
  });
  head.append(
    el("div", { class: "settings-search" }, [
      el("label", { class: "sr-only", for: "settings-search", text: t("settings.search.placeholder") }),
      input,
      status,
      results,
    ])
  );
  /* Keep the index fresh if a future settings field is added. */
  void SETTINGS_INDEX;
}

function section(titleKey, children, noteKey = "") {
  const node = el("div", { class: "card" }, [el("h2", { text: t(titleKey) })]);
  if (noteKey) node.append(el("p", { class: "muted", text: t(noteKey) }));
  for (const child of children) node.append(child);
  return node;
}

function mountAppearance({ getSettings, update }) {
  const panel = panelFor("appearance");
  if (!panel) return;
  const settings = getSettings();

  /* Add the contrast choice to the existing theme radio group. */
  const group = panel.querySelector(".radio-group");
  if (group && !group.querySelector('input[value="contrast"]')) {
    const label = el("label", { class: "radio-option" }, [
      el("input", { type: "radio", name: "theme-choice", value: "contrast" }),
      el("span", { class: "radio-text" }, [
        el("strong", { text: t("settings.appearance.contrast") }),
        el("span", { text: t("settings.appearance.contrastNote") }),
      ]),
    ]);
    label.querySelector("input").addEventListener("change", () => {
      setTheme("contrast");
      update({ theme: "contrast" });
    });
    group.append(label);
  }

  const accentButtons = el("div", { class: "accent-grid" });
  const paintAccents = () => {
    clear(accentButtons);
    const active = normalizeAccent(getSettings().accent);
    for (const accent of ACCENTS) {
      const button = el(
        "button",
        {
          class: `accent-choice${accent.id === active ? " is-active" : ""}`,
          type: "button",
          "aria-pressed": String(accent.id === active),
          "aria-label": t(accent.nameKey),
          title: t(accent.nameKey),
        },
        [accentSwatch(accent), el("span", { text: t(accent.nameKey) })]
      );
      button.addEventListener("click", () => {
        applyAccent(accent.id, { documentRef: document });
        update({ accent: accent.id });
        paintAccents();
      });
      accentButtons.append(button);
    }
  };
  paintAccents();

  const fontToggle = el("input", { type: "checkbox", id: "settings-dyslexia", checked: Boolean(settings.dyslexiaFont) });
  fontToggle.addEventListener("change", () => {
    applyDyslexiaFont(fontToggle.checked, { documentRef: document });
    update({ dyslexiaFont: fontToggle.checked });
    showToast(t(fontToggle.checked ? "settings.appearance.fontOn" : "settings.appearance.fontOff"));
  });
  const tabToggle = el("input", { type: "checkbox", id: "settings-tab-title", checked: settings.tabTitleStatus !== false });
  tabToggle.addEventListener("change", () => update({ tabTitleStatus: tabToggle.checked }));

  panel.append(
    section("settings.appearance.accentTitle", [accentButtons], "settings.appearance.accentNote"),
    section(
      "settings.appearance.readable",
      [
        el("div", { class: "checkbox-row" }, [
          fontToggle,
          el("label", { for: "settings-dyslexia" }, [
            el("span", { text: t("settings.appearance.readable") }),
            el("span", { class: "field-hint", text: t("settings.appearance.readableHint") }),
          ]),
        ]),
      ],
      "settings.appearance.readableNote"
    ),
    section("settings.appearance.tabTitle", [
      el("div", { class: "checkbox-row" }, [
        tabToggle,
        el("label", { for: "settings-tab-title" }, [
          el("span", { text: t("settings.appearance.tabTitle") }),
          el("span", { class: "field-hint", text: t("settings.appearance.tabTitleHint") }),
        ]),
      ]),
    ])
  );
}

function accentSwatch(accent) {
  const swatch = el("span", { class: "accent-swatch" });
  swatch.style.background = accent.light;
  return swatch;
}

function mountAutoLock({ vault, getSettings, update, renderStorageMode }) {
  const panel = panelFor("data");
  if (!panel) return;
  const settings = getSettings();
  const select = el("select", { class: "input", id: "autolock-minutes" });
  for (const minutes of LOCK_TIMEOUTS) {
    select.append(
      el("option", {
        value: String(minutes),
        text: minutes === 0 ? t("settings.autolock.off") : t("settings.autolock.minutes", { count: minutes }),
      })
    );
  }
  select.value = String(normalizeLockMinutes(settings.autoLockMinutes));
  select.addEventListener("change", () => update({ autoLockMinutes: normalizeLockMinutes(select.value) }));

  const lockButton = el("button", {
    class: "btn",
    type: "button",
    text: t("settings.autolock.lockNow"),
  });
  const status = el("p", { class: "field-hint", role: "status" });
  lockButton.addEventListener("click", () => {
    if (getSettings().keyStorageMode !== "passphrase") {
      status.textContent = t("lock.notPassphrase");
      return;
    }
    vault.lock();
    status.textContent = t("settings.autolock.locked");
    showToast(t("settings.autolock.locked"));
    if (renderStorageMode) renderStorageMode();
  });

  panel.prepend(
    section(
      "settings.autolock.title",
      [
        el("div", { class: "field" }, [
          el("label", { class: "label", for: "autolock-minutes", text: t("settings.autolock.label") }),
          select,
          el("p", { class: "field-hint", text: t("settings.autolock.hint") }),
        ]),
        lockButton,
        status,
      ],
      "settings.autolock.note"
    )
  );
}

function mountShortcuts({ getSettings, update }) {
  const tablist = qs(".tabs");
  const main = qs("main");
  if (!tablist || !main) return;
  if (qs('.tab[data-tab="shortcuts"]')) return;
  const tab = el(
    "button",
    {
      class: "tab",
      type: "button",
      role: "tab",
      id: "tab-shortcuts",
      "data-tab": "shortcuts",
      "aria-controls": "panel-shortcuts",
      "aria-selected": "false",
      tabindex: "-1",
      text: t("settings.tab.shortcuts"),
    },
    []
  );
  tablist.append(tab);
  const panel = el("section", {
    class: "tab-panel",
    id: "panel-shortcuts",
    role: "tabpanel",
    "aria-labelledby": "tab-shortcuts",
    tabindex: "0",
    hidden: true,
  });
  main.append(panel);

  let capturing = null;
  let refresh = () => {};

  const paint = () => {
    clear(panel);
    const overrides = getSettings().shortcuts || {};
    const commands = applyOverrides(COMMANDS, overrides);
    panel.append(
      el("p", { class: "panel-note", text: t("settings.shortcuts.note") }),
      el("p", { class: "field-hint", text: t("settings.shortcuts.warning") })
    );
    const list = el("ul", { class: "shortcut-list" });
    for (const command of commands) {
      if (!command.shortcut) continue;
      const id = `${command.id}-shortcut`;
      const row = el("li", { class: "shortcut-row" }, [
        el("span", { class: "shortcut-name", id, text: commandLabel(command) }),
        el("kbd", { class: "shortcut-key", text: formatShortcut(command.shortcut) }),
        el("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("settings.shortcuts.change"),
          "aria-label": t("settings.shortcuts.changeLabel", {
            command: commandLabel(command),
          }),
          on: {
            click: (event) => {
              const button = event.currentTarget;
              capturing = { command, button };
              button.textContent = t("settings.shortcuts.recording");
              button.classList.add("is-recording");
              button.focus();
            },
          },
        }),
        overrides[command.id]
          ? el("button", {
              class: "btn btn-sm btn-quiet",
              type: "button",
              text: t("settings.shortcuts.resetOne"),
              on: {
                click: () => {
                  const next = { ...(getSettings().shortcuts || {}) };
                  delete next[command.id];
                  update({ shortcuts: next });
                  paint();
                },
              },
            })
          : null,
      ]);
      list.append(row);
    }
    const resetAll = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("settings.shortcuts.resetAll"),
      on: {
        click: () => {
          update({ shortcuts: {} });
          paint();
        },
      },
    });
    panel.append(list, el("div", { class: "card-actions" }, [resetAll]));
    const status = el("p", { class: "field-hint", id: "shortcut-status", role: "status" });
    panel.append(status);
    refresh = paint;
  };

  const onKey = (event) => {
    if (!capturing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      capturing = null;
      refresh();
      return;
    }
    if (event.key === "Tab") return;
    event.preventDefault();
    const shortcut = shortcutFromEvent(event);
    if (!shortcut) return;
    const conflict = findConflict(shortcut, applyOverrides(COMMANDS, getSettings().shortcuts || {}), capturing.command.id);
    if (conflict) {
      const status = qs("#shortcut-status");
      if (status) {
        const target = COMMANDS.find((item) => item.id === conflict.id);
        status.textContent =
          conflict.kind === "reserved"
            ? t("settings.shortcuts.reserved", { shortcut: formatShortcut(shortcut) })
            : t("settings.shortcuts.conflict", {
                shortcut: formatShortcut(shortcut),
                command: target ? t(target.labelKey) : conflict.label,
              });
      }
      return;
    }
    const next = setOverride(getSettings().shortcuts || {}, capturing.command.id, shortcut);
    capturing = null;
    update({ shortcuts: next });
    paint();
    showToast(t("settings.shortcuts.saved", { shortcut: formatShortcut(shortcut) }));
  };
  document.addEventListener("keydown", onKey, true);

  paint();
}
