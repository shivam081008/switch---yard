/**
 * Recovery screen shown when stored chats fail validation.
 *
 * Nothing is wiped automatically. The user can restore the newest valid
 * snapshot, download the damaged data for inspection, or start fresh after a
 * confirmation. Keys are never part of a snapshot.
 */
import { el } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { confirmAction } from "./ui/dialog.js";
import { t } from "./i18n.js";
import { damagedExport, latestValidSnapshot, validateSnapshot } from "./snapshots.js";
import { createImageLibrary, importedImageRecord } from "./images-store.js";

/** Split raw stored chats into readable and damaged records. */
export function partitionChats(raw, validate) {
  const valid = [];
  const damaged = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    try {
      valid.push(validate(entry));
    } catch (error) {
      damaged.push(entry);
    }
  }
  return { valid, damaged };
}

function download(text) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = el("a", {
    href: url,
    download: `switchyard-damaged-${new Date().toISOString().slice(0, 10)}.json`,
  });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function showRecovery({ damaged = [], snapshotStore = null, store, database = null, onDone } = {}) {
  const dialog = el("dialog", { class: "dialog recovery-dialog", "aria-labelledby": "recovery-title" });
  const status = el("p", { class: "field-hint", role: "status", "aria-live": "polite" });
  const close = () => {
    if (typeof dialog.close === "function") dialog.close();
    dialog.remove();
    if (onDone) onDone();
  };

  const restoreButton = el("button", {
    class: "btn btn-primary",
    type: "button",
    text: t("recovery.restore"),
  });
  restoreButton.addEventListener("click", async () => {
    if (!snapshotStore) {
      status.textContent = t("recovery.noSnapshot");
      return;
    }
    let snapshots = [];
    try {
      snapshots = await snapshotStore.all();
    } catch (error) {
      snapshots = [];
    }
    const snapshot = latestValidSnapshot(snapshots.filter(validateSnapshot));
    if (!snapshot) {
      status.textContent = t("recovery.noSnapshot");
      return;
    }
    try {
      await store.importMany(snapshot.chats);
      if (Array.isArray(snapshot.images) && snapshot.images.length) {
        const library = createImageLibrary({ database });
        for (const raw of snapshot.images) {
          const record = await importedImageRecord(raw);
          if (record) await library.add(record);
        }
      }
      showToast(t("recovery.restored"));
      window.location.reload();
    } catch (error) {
      status.textContent = t("recovery.restoreFailed");
    }
  });

  const exportButton = el("button", {
    class: "btn",
    type: "button",
    text: t("recovery.export"),
  });
  exportButton.addEventListener("click", () => {
    download(damagedExport(damaged));
    status.textContent = t("recovery.exported");
  });

  const freshButton = el("button", {
    class: "btn btn-danger-quiet",
    type: "button",
    text: t("recovery.fresh"),
  });
  freshButton.addEventListener("click", async () => {
    const confirmed = await confirmAction({
      title: t("recovery.freshTitle"),
      message: t("recovery.freshMessage"),
      confirmLabel: t("recovery.fresh"),
      danger: true,
    });
    if (!confirmed) return;
    try {
      await store.clear();
      window.location.reload();
    } catch (error) {
      status.textContent = t("recovery.restoreFailed");
    }
  });

  dialog.append(
    el("h2", { class: "dialog-title", id: "recovery-title", text: t("recovery.title") }),
    el("p", { class: "dialog-text", text: t("recovery.text") }),
    status,
    el("div", { class: "dialog-actions" }, [restoreButton, exportButton, freshButton]),
    el("div", { class: "dialog-actions" }, [
      el("button", {
        class: "btn btn-quiet",
        type: "button",
        text: t("recovery.later"),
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
  restoreButton.focus();
  return dialog;
}
