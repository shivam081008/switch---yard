/** Short status messages, announced politely to screen readers. */
import { el } from "./dom.js";

let region = null;
const timers = new WeakMap();

function ensureRegion() {
  if (region && document.body.contains(region)) return region;
  region = el("div", {
    class: "toast-region",
    id: "toast-region",
    role: "status",
    "aria-live": "polite",
  });
  document.body.append(region);
  return region;
}

export function showToast(message, { kind = "info", timeout = 6000, action = null } = {}) {
  const host = ensureRegion();
  const actionButton = action
    ? el("button", {
        class: "toast-action",
        type: "button",
        text: action.label,
        on: {
          click: () => {
            dismiss(node);
            action.onSelect();
          },
        },
      })
    : null;
  const node = el("div", { class: `toast toast-${kind}` }, [
    el("p", { class: "toast-text", text: message }),
    actionButton,
    el("button", {
      class: "toast-close",
      type: "button",
      "aria-label": action && action.closeLabel ? action.closeLabel : "Dismiss message",
      text: action && action.closeText ? action.closeText : "Close",
      on: {
        click: () => dismiss(node),
      },
    }),
  ]);
  host.append(node);
  if (timeout > 0) {
    const timer = window.setTimeout(() => dismiss(node), timeout);
    timers.set(node, timer);
  }
  return node;
}

function dismiss(node) {
  const timer = timers.get(node);
  if (timer) window.clearTimeout(timer);
  if (node && node.parentNode) node.remove();
}
