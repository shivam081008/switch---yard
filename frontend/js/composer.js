/**
 * Composer extras: history recall, the context meter, the draft token count,
 * long paste blocks, the key-in-message guard and slash commands.
 *
 * All scanning, counting and collapsing happens in this tab. Nothing here logs
 * a draft or sends anything anywhere.
 */
import { clear, el, qs, setText } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { showToast } from "./ui/toast.js";
import { t } from "./i18n.js";
import { createHistoryRecall, shouldRecall } from "./history-recall.js";
import {
  contextLabelKey,
  contextMeter,
  estimateMessages,
  estimateTokens,
} from "./tokens.js";
import { removeMatches, scanForSecrets, scanSummary } from "./key-scan.js";
import { collapsedLabel, summarizePaste, PASTE_THRESHOLD } from "./paste.js";
import { isSlashQuery, parseSlash, slashItems, slashQuery } from "./slash.js";
import { buildCommandItems } from "./commands.js";

export const TOKEN_COUNT_MIN_CHARS = 200;

export function createComposerExtras({
  getSettings,
  getChat,
  activeEntry,
  listModels,
  onCommand,
  onBlocked,
  onDraftChanged,
} = {}) {
  const form = qs("#composer");
  const input = qs("#composer-input");
  let recall = createHistoryRecall({ messages: getChat() ? getChat().messages : [] });
  let paste = null;
  let slashIndex = 0;
  let slashOpen = false;
  let lastChatId = null;

  /* ----- context meter ----- */
  const meterBar = el("span", { class: "context-bar-fill", "aria-hidden": "true" });
  const meterLabel = el("span", { class: "context-label" });
  const meter = el(
    "div",
    {
      class: "context-meter",
      id: "context-meter",
      role: "status",
      "aria-live": "polite",
      "aria-atomic": "true",
    },
    [
      el("span", { class: "context-title", text: t("composer.context.label") }),
      el("span", { class: "context-bar", "aria-hidden": "true" }, [meterBar]),
      meterLabel,
    ]
  );
  meter.title = t("composer.context.tooltip");

  const draftMeta = el("p", { class: "draft-meta", id: "draft-meta", hidden: true });
  const draftTokens = el("span", { class: "draft-tokens" });
  draftMeta.append(draftTokens);

  /* ----- paste block ----- */
  const pasteBlock = el("div", { class: "paste-block", id: "paste-block", hidden: true });
  const pasteTitle = el("span", { class: "paste-first-line" });
  const pasteMeta = el("span", { class: "paste-meta" });
  const pasteExpand = el("button", {
    class: "btn btn-sm",
    type: "button",
    id: "paste-expand",
    text: t("composer.paste.expand"),
  });
  pasteBlock.append(
    el("span", { class: "paste-badge", text: t("composer.paste.badge") }),
    el("span", { class: "paste-text" }, [pasteTitle, pasteMeta]),
    pasteExpand
  );

  /* ----- slash list ----- */
  const slashList = el("ul", {
    class: "slash-list",
    id: "slash-list",
    role: "listbox",
    "aria-label": t("composer.slash.label"),
    hidden: true,
  });
  const slashStatus = el("p", {
    class: "sr-only",
    id: "slash-status",
    role: "status",
    "aria-live": "polite",
  });

  function mount() {
    if (!form || !input) return;
    const box = qs(".composer-box", form) || form;
    if (box.classList) box.classList.add("has-extras");
    input.before(pasteBlock);
    const host = qs(".composer-bar", form);
    if (host && host.parentElement) {
      host.parentElement.after(draftMeta);
      draftMeta.after(meter);
    } else {
      form.append(draftMeta, meter);
    }
    form.append(slashList, slashStatus);
    bind();
    refresh();
  }

  function currentDraft() {
    return input ? input.value : "";
  }

  function updateMeter() {
    const entry = activeEntry ? activeEntry() : null;
    const chat = getChat ? getChat() : null;
    const messages = chat ? chat.messages : [];
    const settings = getSettings ? getSettings() : {};
    const used =
      estimateMessages(messages) +
      estimateTokens(currentDraft()) +
      estimateTokens(chat && chat.systemPrompt ? chat.systemPrompt : settings.globalOptions?.systemPrompt || "");
    const limit = entry && entry.contextWindow ? entry.contextWindow : 0;
    const report = contextMeter({ used, limit });
    if (!limit) {
      meter.hidden = true;
      return;
    }
    meter.hidden = false;
    meter.dataset.level = report.level;
    meterBar.style.width = `${report.percent}%`;
    const label = t(contextLabelKey(report.level), { percent: report.percent });
    setText(meterLabel, label);
    meter.setAttribute("aria-label", `${t("composer.context.label")}: ${label}`);
    meter.title = t("composer.context.tooltip");
  }

  function updateDraftMeta() {
    const draft = currentDraft();
    if (!input) return;
    const visible = draft.length >= TOKEN_COUNT_MIN_CHARS;
    draftMeta.hidden = !visible;
    if (!visible) return;
    setText(draftTokens, t("composer.tokens", { count: estimateTokens(draft) }));
    draftMeta.title = t("composer.tokens.title");
  }

  function refresh() {
    const chat = getChat ? getChat() : null;
    const id = chat ? chat.id : null;
    if (id !== lastChatId) {
      lastChatId = id;
      recall.setMessages(chat ? chat.messages : []);
      clearPaste();
    }
    updateMeter();
    updateDraftMeta();
  }

  /* ----- recall ----- */
  function applyRecall(value) {
    if (!input || value === null) return;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const end = input.value.length;
    input.setSelectionRange(end, end);
    onDraftChanged && onDraftChanged(input.value);
  }

  /* ----- paste collapse ----- */
  function showPaste() {
    if (!paste || !input) return;
    pasteBlock.hidden = false;
    setText(pasteTitle, collapsedLabel(paste));
    setText(
      pasteMeta,
      t("composer.paste.meta", { count: paste.length, lines: paste.lines })
    );
    pasteExpand.setAttribute("aria-expanded", "false");
    input.classList.add("is-collapsed");
    input.hidden = true;
    pasteExpand.focus({ preventScroll: false });
  }

  function clearPaste() {
    paste = null;
    if (!input) return;
    pasteBlock.hidden = true;
    input.classList.remove("is-collapsed");
    input.hidden = false;
    pasteExpand.setAttribute("aria-expanded", "true");
  }

  function expandPaste() {
    if (!paste || !input) return;
    input.hidden = false;
    input.classList.remove("is-collapsed");
    pasteBlock.hidden = true;
    paste = null;
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }

  function maybeCollapsePaste() {
    const draft = currentDraft();
    const summary = summarizePaste(draft);
    if (!summary) {
      if (paste) clearPaste();
      return;
    }
    if (paste && draft === paste.text) return;
    paste = summary;
    showPaste();
  }

  /* ----- key warning ----- */
  function warningDialog(matches) {
    return new Promise((resolve) => {
      const dialog = el("dialog", {
        class: "dialog warning-dialog",
        "aria-labelledby": "key-warning-title",
      });
      const types = scanSummary(matches)
        .map((type) => t(`scan.type.${type === "high-entropy" ? "highEntropy" : type.replace(/-([a-z])/g, (m, c) => c.toUpperCase())}`))
        .join(", ");
      const close = (choice) => {
        if (typeof dialog.close === "function") dialog.close();
        dialog.remove();
        resolve(choice);
      };
      dialog.append(
        el("h2", { class: "dialog-title", id: "key-warning-title", text: t("composer.keyWarning.title") }),
        el("p", { class: "dialog-text", text: t("composer.keyWarning.text", { types }) }),
        el("div", { class: "dialog-actions" }, [
          el("button", {
            class: "btn btn-primary",
            type: "button",
            text: t("composer.keyWarning.remove"),
            on: { click: () => close("remove") },
          }),
          el("button", {
            class: "btn",
            type: "button",
            text: t("composer.keyWarning.send"),
            on: { click: () => close("send") },
          }),
          el("button", {
            class: "btn btn-quiet",
            type: "button",
            text: t("composer.keyWarning.cancel"),
            on: { click: () => close("cancel") },
          }),
        ])
      );
      dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        close("cancel");
      });
      document.body.append(dialog);
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "open");
      const first = dialog.querySelector("button");
      if (first) first.focus();
    });
  }

  /**
   * Gate before a send or a conversion. Returns { action, text } where action
   * is send, handled (a slash command ran) or stop.
   */
  async function gate(text) {
    const settings = getSettings ? getSettings() : {};
    const slash = parseSlash(text);
    if (slash) {
      const fallback = qs("#composer-input");
      if (fallback) {
        fallback.value = "";
        fallback.dispatchEvent(new Event("input", { bubbles: true }));
      }
      clearPaste();
      if (onCommand) onCommand(slash.id, slash.args);
      return { action: "handled", text: "" };
    }
    if (settings.keyWarning === false) return { action: "send", text };
    const matches = scanForSecrets(text);
    if (!matches.length) return { action: "send", text };
    const choice = await warningDialog(matches);
    if (choice === "send") return { action: "send", text };
    if (choice === "remove") {
      const cleaned = removeMatches(text, matches);
      if (input) {
        input.value = cleaned;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        if (cleaned) input.focus();
      }
      showToast(t("composer.keyWarning.removed"));
      return { action: "stop", text: cleaned };
    }
    if (onBlocked) onBlocked();
    return { action: "stop", text };
  }

  /* ----- slash commands ----- */
  function paintSlash() {
    const query = slashQuery(currentDraft());
    if (query === null) {
      closeSlash();
      return;
    }
    const items = slashItems(buildCommandItems(commandContext()), query);
    clear(slashList);
    if (!items.length) {
      slashList.append(
        el("li", { class: "slash-empty", role: "presentation", text: t("composer.slash.empty") })
      );
      slashList.hidden = false;
      slashOpen = true;
      setText(slashStatus, t("composer.slash.empty"));
      slashIndex = -1;
      return;
    }
    slashIndex = Math.max(0, Math.min(slashIndex, items.length - 1));
    items.forEach((item, index) => {
      const option = el(
        "li",
        {
          class: `slash-option${index === slashIndex ? " is-active" : ""}`,
          id: `slash-option-${index}`,
          role: "option",
          "aria-selected": String(index === slashIndex),
        },
        [
          el("span", { class: "slash-name", text: `/${item.name}` }),
          el("span", { class: "slash-label", text: item.label }),
        ]
      );
      option.addEventListener("mousedown", (event) => {
        event.preventDefault();
        runSlash(item);
      });
      slashList.append(option);
    });
    slashList.hidden = false;
    slashOpen = true;
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", "slash-list");
    input.setAttribute("aria-activedescendant", `slash-option-${slashIndex}`);
    setText(slashStatus, t("composer.slash.hint"));
  }

  function commandContext() {
    return {
      settings: getSettings ? getSettings() : {},
      hooks: {
        listModels,
        hasChat: () => Boolean(getChat && getChat()),
      },
    };
  }

  function closeSlash() {
    if (!slashOpen) return;
    slashOpen = false;
    slashList.hidden = true;
    clear(slashList);
    if (input) {
      input.removeAttribute("aria-expanded");
      input.removeAttribute("aria-activedescendant");
    }
  }

  function runSlash(item) {
    closeSlash();
    if (input) {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (onCommand) onCommand(item.id, []);
  }

  function slashKey(event) {
    if (!slashOpen) return false;
    const options = slashList.querySelectorAll(".slash-option");
    if (event.key === "Escape") {
      event.preventDefault();
      closeSlash();
      return true;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!options.length) return true;
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      slashIndex = (slashIndex + direction + options.length) % options.length;
      options.forEach((option, index) => {
        option.classList.toggle("is-active", index === slashIndex);
        option.setAttribute("aria-selected", String(index === slashIndex));
      });
      input.setAttribute("aria-activedescendant", `slash-option-${slashIndex}`);
      return true;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      if (slashIndex < 0 || !options.length) return false;
      event.preventDefault();
      event.stopPropagation();
      const item = slashItems(buildCommandItems(commandContext()), slashQuery(currentDraft()))[slashIndex];
      if (item) runSlash(item);
      return true;
    }
    return false;
  }

  /* ----- events ----- */
  function bind() {
    input.addEventListener("keydown", (event) => {
      if (slashKey(event)) return;
      const recallKey = shouldRecall({
        key: event.key,
        value: input.value,
        selectionStart: input.selectionStart,
        selectionEnd: input.selectionEnd,
        shiftKey: event.shiftKey,
        modifiers: event.ctrlKey || event.metaKey || event.altKey,
      });
      if (!recallKey) return;
      const value = event.key === "ArrowUp" ? recall.up(input.value) : recall.down();
      if (value === null) return;
      event.preventDefault();
      applyRecall(value);
    });
    input.addEventListener("input", () => {
      paintSlash();
      updateMeter();
      updateDraftMeta();
    });
    input.addEventListener("blur", () => {
      window.setTimeout(() => closeSlash(), 120);
    });
    input.addEventListener("paste", (event) => {
      const text = event.clipboardData ? event.clipboardData.getData("text") : "";
      if (!text || text.length <= PASTE_THRESHOLD) return;
      window.setTimeout(() => maybeCollapsePaste(), 0);
    });
    pasteExpand.addEventListener("click", () => expandPaste());
  }

  return {
    mount,
    refresh,
    gate,
    clearPaste,
    expandPaste,
    collapsePaste: maybeCollapsePaste,
    reset() {
      recall.reset();
      clearPaste();
      closeSlash();
      slashIndex = 0;
      refresh();
    },
    hasPaste() {
      return Boolean(paste);
    },
    meter,
  };
}
