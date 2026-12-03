/**
 * Message display extras: table tools, timestamps, the details panel and the
 * selection quote button.
 */
import { copyToClipboard, el } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { t } from "./i18n.js";
import { rowsFromTable, tableToCsv, tableToMarkdown } from "./tables.js";
import { detailRows } from "./details.js";
import { fullDateTime, messageTime } from "./datetime.js";
import { formatQuote } from "./selection.js";

/** Wrap wide tables in a focusable scroller and add the copy buttons. */
export function decorateTables(container) {
  if (!container || typeof container.querySelectorAll !== "function") return;
  for (const table of container.querySelectorAll("table")) {
    if (table.closest(".table-wrap")) continue;
    const wrap = el("div", {
      class: "table-wrap",
      role: "region",
      tabindex: "0",
      "aria-label": t("table.region"),
    });
    table.replaceWith(wrap);
    wrap.append(table);
    const tools = el("div", { class: "table-tools" }, [
      el("button", {
        class: "btn btn-sm btn-quiet",
        type: "button",
        text: t("table.csv"),
        on: {
          click: async () => {
            const copied = await copyToClipboard(tableToCsv(rowsFromTable(table)));
            showToast(copied ? t("table.copied") : t("chat.toast.copyBlocked"), {
              kind: copied ? "info" : "warn",
            });
          },
        },
      }),
      el("button", {
        class: "btn btn-sm btn-quiet",
        type: "button",
        text: t("table.markdown"),
        on: {
          click: async () => {
            const copied = await copyToClipboard(tableToMarkdown(rowsFromTable(table)));
            showToast(copied ? t("table.copied") : t("chat.toast.copyBlocked"), {
              kind: copied ? "info" : "warn",
            });
          },
        },
      }),
    ]);
    wrap.before(tools);
  }
}

/** A time element whose title carries the full date and time. */
export function timestampNode(createdAt, { visible = true } = {}) {
  if (!visible) return null;
  return el("time", {
    class: "message-time",
    datetime: new Date(Number(createdAt)).toISOString(),
    text: messageTime(createdAt),
    title: fullDateTime(createdAt),
    tabindex: "0",
  });
}

/** Collapsible response details, collapsed by default. */
export function detailsPanel(message, providerLabel) {
  const rows = detailRows(message && message.details);
  if (!rows.length) return null;
  const list = el(
    "dl",
    { class: "details-list" },
    rows.flatMap((row) => [
      el("dt", { text: t(row.labelKey) }),
      el("dd", {
        text:
          row.labelKey === "details.provider" && providerLabel
            ? providerLabel
            : row.valueKey
              ? t(row.valueKey)
              : row.value,
      }),
    ])
  );
  return el("details", { class: "message-details" }, [
    el("summary", { text: t("details.title") }),
    list,
  ]);
}

/**
 * Show a quote button near a text selection inside a reply. Keyboard users get
 * the same action from the command palette.
 */
export function attachSelectionQuote(root, { onQuote } = {}) {
  if (!root || typeof document === "undefined") return () => {};
  const button = el(
    "button",
    {
      class: "quote-button",
      type: "button",
      hidden: true,
      text: t("selection.quote"),
    }
  );
  document.body.append(button);

  const hide = () => {
    button.hidden = true;
  };

  const onSelectionChange = () => {
    const selection = window.getSelection ? window.getSelection() : null;
    if (!selection || selection.isCollapsed || !selection.rangeCount) {
      hide();
      return;
    }
    const text = String(selection.toString() || "").trim();
    if (!text) {
      hide();
      return;
    }
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const element = node.nodeType === 1 ? node : node.parentElement;
    if (!element || !root.contains(element) || element.closest("pre, code")) {
      hide();
      return;
    }
    const rect = range.getBoundingClientRect();
    button.hidden = false;
    button.style.top = `${Math.max(8, rect.top - 40)}px`;
    button.style.left = `${Math.min(window.innerWidth - 180, Math.max(8, rect.left))}px`;
    button.dataset.quote = formatQuote(text);
  };

  const onClick = () => {
    const quote = button.dataset.quote || "";
    hide();
    if (quote && onQuote) onQuote(quote);
  };

  document.addEventListener("selectionchange", onSelectionChange);
  button.addEventListener("click", onClick);
  window.addEventListener("scroll", hide, { passive: true });

  return () => {
    document.removeEventListener("selectionchange", onSelectionChange);
    button.removeEventListener("click", onClick);
    window.removeEventListener("scroll", hide);
    button.remove();
  };
}
