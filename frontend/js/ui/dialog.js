/** Native dialog helpers. Focus handling and Escape come from the element. */
import { el } from "./dom.js";

export function openDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute("open", "open");
  }
  const focusable = dialog.querySelector(
    "input:not([type=hidden]), select, textarea, button:not(.dialog-close), a[href]"
  );
  if (focusable) {
    window.setTimeout(() => focusable.focus(), 30);
  }
}

export function closeDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute("open");
  }
}

export function buildDialog({ id, title, body, confirmLabel = "Confirm", cancelLabel = "Cancel" }) {
  const headingId = `${id}-title`;
  const dialog = el("dialog", { class: "dialog", id, "aria-labelledby": headingId }, [
    el("h2", { class: "dialog-title", id: headingId, text: title }),
    el("div", { class: "dialog-body" }, Array.isArray(body) ? body : [body]),
    el("div", { class: "dialog-actions" }, [
      el("button", {
        class: "btn",
        type: "button",
        "data-role": "cancel",
        text: cancelLabel,
      }),
      el("button", {
        class: "btn btn-primary",
        type: "button",
        "data-role": "confirm",
        text: confirmLabel,
      }),
    ]),
  ]);
  return dialog;
}

/**
 * Ask a yes or no question with a native dialog.
 * Resolves true for confirm, false for cancel or Escape.
 */
export function confirmAction({
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
}) {
  return new Promise((resolve) => {
    const dialog = buildDialog({
      id: "confirm-dialog",
      title,
      body: el("p", { class: "prose", text: message }),
      confirmLabel,
      cancelLabel,
    });
    if (danger) {
      const confirmButton = dialog.querySelector('[data-role="confirm"]');
      confirmButton.classList.add("btn-danger");
    }
    const finish = (value) => {
      closeDialog(dialog);
      dialog.remove();
      resolve(value);
    };
    dialog.querySelector('[data-role="confirm"]').addEventListener("click", () => finish(true));
    dialog.querySelector('[data-role="cancel"]').addEventListener("click", () => finish(false));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener("close", () => finish(false));
    document.body.append(dialog);
    openDialog(dialog);
  });
}

/** Ask for a single line of text. Resolves the text or null. */
export function promptText({
  title,
  label,
  value = "",
  confirmLabel = "Save",
  maxLength = 200,
}) {
  return new Promise((resolve) => {
    const inputId = "prompt-input";
    const input = el("input", {
      type: "text",
      id: inputId,
      class: "input",
      value,
      maxlength: maxLength,
      autocomplete: "off",
    });
    const dialog = buildDialog({
      id: "prompt-dialog",
      title,
      body: el("div", { class: "field" }, [
        el("label", { class: "label", for: inputId, text: label }),
        input,
      ]),
      confirmLabel,
    });
    const finish = (result) => {
      closeDialog(dialog);
      dialog.remove();
      resolve(result);
    };
    dialog.querySelector('[data-role="confirm"]').addEventListener("click", () => finish(input.value));
    dialog.querySelector('[data-role="cancel"]').addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(null);
    });
    dialog.addEventListener("close", () => finish(null));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        finish(input.value);
      }
    });
    document.body.append(dialog);
    openDialog(dialog);
    input.focus();
    input.select();
  });
}
