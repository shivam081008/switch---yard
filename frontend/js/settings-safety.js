/**
 * Settings cards for data safety and small details: storage usage, cleanup,
 * settings-only transfer, alerts and hints.
 */
import { clear, el, qs, setText } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { confirmAction } from "./ui/dialog.js";
import { icon } from "./ui/icons.js";
import { t } from "./i18n.js";
import { formatDate } from "./i18n.js";
import { DRAFTS_KEY } from "./drafts.js";
import { TRASH_KEY } from "./trash.js";
import { bytesOf, buildUsageReport, cleanupPreview, formatBytes } from "./storage-usage.js";
import { buildSettingsExport, parseSettingsImport, settingsDiff } from "./settings-transfer.js";
import { loadPresets, savePresets } from "./presets.js";
import { notificationAction } from "./notifications.js";
import { playTone, requestNotificationPermission } from "./notify.js";
import { resetHints } from "./hints.js";

function card(titleKey, noteKey) {
  return el("section", { class: "card" }, [
    el("h2", { text: t(titleKey) }),
    noteKey ? el("p", { class: "muted", text: t(noteKey) }) : null,
  ]);
}

function download(filename, text, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = el("a", { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function mountSettingsSafety({
  area,
  getSettings,
  update,
  store,
  trashStore = null,
  vault = null,
  snapshotStore = null,
} = {}) {
  const dataPanel = qs("#panel-data");
  if (!dataPanel) return;

  /* ----- storage usage ----- */
  const usageCard = card("storage.title", "storage.note");
  const usageBody = el("div", { class: "storage-usage" });
  const refreshButton = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("storage.refresh"),
  });
  usageCard.append(usageBody, el("div", { class: "card-actions" }, [refreshButton]));

  async function cacheNames() {
    try {
      if (typeof caches === "undefined") return [];
      const names = await caches.keys();
      const kept = [];
      for (const name of names) {
        if (!name.startsWith("switchyard-")) continue;
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const request of keys) kept.push(request.url);
      }
      return kept;
    } catch (error) {
      return [];
    }
  }

  async function paintUsage() {
    clear(usageBody);
    const chats = store ? await store.list() : [];
    let estimate = null;
    try {
      if (navigator.storage && navigator.storage.estimate) estimate = await navigator.storage.estimate();
    } catch (error) {
      estimate = null;
    }
    const report = buildUsageReport({
      estimate,
      chats,
      trash: area.get(TRASH_KEY, []),
      drafts: area.get(DRAFTS_KEY, {}),
      settings: area.get("switchyard.settings", {}),
      cacheNames: await cacheNames(),
    });
    const total = el("p", {
      class: "storage-total",
      text: report.quota
        ? t("storage.usedOf", { used: formatBytes(report.usage), quota: formatBytes(report.quota) })
        : t("storage.used", { used: formatBytes(report.usage) }),
    });
    const list = el(
      "ul",
      { class: "storage-list" },
      Object.entries(report.areas).map(([name, bytes]) =>
        el("li", { class: "storage-row" }, [
          el("span", { text: t(`storage.area.${name}`) }),
          el("span", { class: "storage-bytes", text: formatBytes(bytes) }),
        ])
      )
    );
    usageBody.append(total, list);
  }
  refreshButton.addEventListener("click", () => paintUsage());

  /* ----- cleanup ----- */
  const cleanupCard = card("storage.cleanup.title", "storage.cleanup.note");
  const cutoff = el("input", {
    class: "input",
    type: "date",
    id: "cleanup-date",
    "aria-label": t("storage.cleanup.date"),
  });
  const includeTrash = el("input", { type: "checkbox", id: "cleanup-trash" });
  const includeCaches = el("input", { type: "checkbox", id: "cleanup-caches" });
  const cleanupPreviewNode = el("p", { class: "field-hint", role: "status", "aria-live": "polite" });
  const previewButton = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("storage.cleanup.previewButton"),
  });
  const runButton = el("button", {
    class: "btn btn-sm btn-danger-quiet",
    type: "button",
    text: t("storage.cleanup.run"),
    disabled: true,
  });
  let pending = null;

  function readCutoff() {
    if (!cutoff.value) return null;
    const stamp = new Date(`${cutoff.value}T00:00:00`).getTime();
    return Number.isFinite(stamp) ? stamp : null;
  }

  async function buildPreview() {
    const chats = store ? await store.list() : [];
    const trash = trashStore ? trashStore.list() : area.get(TRASH_KEY, []);
    const names = includeCaches.checked ? await cacheNames() : [];
    pending = cleanupPreview({
      chats,
      before: readCutoff(),
      trash,
      cacheNames: names,
      includeTrash: includeTrash.checked,
      includeCaches: includeCaches.checked,
    });
    pending.trash = includeTrash.checked ? trash : [];
    setText(
      cleanupPreviewNode,
      pending.empty
        ? t("storage.cleanup.empty")
        : t("storage.cleanup.summary", {
            chats: pending.chatCount,
            trash: pending.trashCount,
            caches: pending.cacheCount,
            size: formatBytes(pending.bytes),
          })
    );
    runButton.disabled = pending.empty;
  }

  previewButton.addEventListener("click", () => buildPreview().catch(() => {}));
  runButton.addEventListener("click", async () => {
    if (!pending || pending.empty) return;
    const confirmed = await confirmAction({
      title: t("storage.cleanup.confirmTitle"),
      message: t("storage.cleanup.summary", {
        chats: pending.chatCount,
        trash: pending.trashCount,
        caches: pending.cacheCount,
        size: formatBytes(pending.bytes),
      }),
      confirmLabel: t("storage.cleanup.run"),
      danger: true,
    });
    if (!confirmed) return;
    for (const chat of pending.chats) await store.remove(chat.id);
    if (pending.trash.length) {
      if (trashStore) {
        for (const entry of pending.trash) trashStore.drop(entry.trashId);
      } else {
        const removed = new Set(pending.trash.map((entry) => entry.trashId));
        const kept = (area.get(TRASH_KEY, []) || []).filter((entry) => !removed.has(entry.trashId));
        area.set(TRASH_KEY, kept);
      }
    }
    if (includeCaches.checked) {
      try {
        const names = await caches.keys();
        await Promise.all(
          names.filter((name) => name.startsWith("switchyard-static-")).map((name) => caches.delete(name))
        );
      } catch (error) {
        /* cache storage may be unavailable */
      }
    }
    pending = null;
    runButton.disabled = true;
    setText(cleanupPreviewNode, "");
    await paintUsage();
    showToast(t("storage.cleanup.done"));
  });

  cleanupCard.append(
    el("div", { class: "field" }, [
      el("label", { class: "label", for: "cleanup-date", text: t("storage.cleanup.date") }),
      cutoff,
    ]),
    el("div", { class: "checkbox-row" }, [
      includeTrash,
      el("label", { for: "cleanup-trash" }, [el("span", { text: t("storage.cleanup.trash") })]),
    ]),
    el("div", { class: "checkbox-row" }, [
      includeCaches,
      el("label", { for: "cleanup-caches" }, [el("span", { text: t("storage.cleanup.caches") })]),
    ]),
    cleanupPreviewNode,
    el("div", { class: "card-actions" }, [previewButton, runButton])
  );

  /* ----- settings only transfer ----- */
  const transferCard = card("transfer.title", "transfer.note");
  const exportButton = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("transfer.export"),
  });
  exportButton.addEventListener("click", () => {
    const stamp = new Date().toISOString().slice(0, 10);
    download(
      `switchyard-settings-${stamp}.json`,
      buildSettingsExport(getSettings(), loadPresets(area))
    );
    showToast(t("transfer.exported"));
  });
  const importInput = el("input", {
    class: "input",
    type: "file",
    id: "settings-import",
    accept: "application/json,.json",
    "aria-label": t("transfer.import"),
  });
  const importNote = el("p", { class: "field-hint", role: "status", "aria-live": "polite" });
  importInput.addEventListener("change", async () => {
    const file = importInput.files && importInput.files[0];
    if (!file) return;
    try {
      const parsed = parseSettingsImport(await file.text());
      const changes = settingsDiff(getSettings(), parsed.settings);
      const fields = changes.length
        ? changes.map((entry) => t(entry.labelKey)).join(", ")
        : t("transfer.noChanges");
      const message = parsed.presets.length
        ? `${fields}. ${t("transfer.presets", { count: parsed.presets.length })}`
        : fields;
      const confirmed = await confirmAction({
        title: t("transfer.confirmTitle"),
        message: t("transfer.preview", { count: changes.length, fields: message }),
        confirmLabel: t("transfer.confirm"),
      });
      if (!confirmed) return;
      update({
        ...parsed.settings,
        keyStorageMode: getSettings().keyStorageMode,
      });
      if (parsed.presets.length) savePresets(area, parsed.presets);
      setText(importNote, t("transfer.done"));
      showToast(t("transfer.done"));
    } catch (error) {
      setText(importNote, error && error.message ? t("transfer.failed") : t("transfer.failed"));
    } finally {
      importInput.value = "";
    }
  });
  transferCard.append(
    el("div", { class: "card-actions" }, [exportButton]),
    el("div", { class: "field" }, [
      el("label", { class: "label", for: "settings-import", text: t("transfer.import") }),
      importInput,
      importNote,
    ])
  );

  dataPanel.append(usageCard, cleanupCard, transferCard);

  /* ----- alerts ----- */
  const appearancePanel = qs("#panel-appearance");
  let paintAlerts = () => {};
  if (appearancePanel) {
    const alertsCard = card("notify.title", "notify.note");
    const sound = el("input", { type: "checkbox", id: "notify-sound" });
    const desktop = el("input", { type: "checkbox", id: "notify-desktop" });
    const volume = el("input", {
      class: "input",
      type: "range",
      id: "notify-volume",
      min: "0",
      max: "1",
      step: "0.05",
    });
    const permissionNote = el("p", { class: "field-hint", role: "status" });
    paintAlerts = () => {
      const settings = getSettings();
      sound.checked = Boolean(settings.notificationSound);
      desktop.checked = Boolean(settings.notificationDesktop);
      volume.value = String(settings.notificationVolume);
      volume.disabled = !sound.checked;
      const action = notificationAction({
        enabled: desktop.checked,
        permission: typeof Notification === "undefined" ? "unsupported" : Notification.permission,
        supported: typeof Notification !== "undefined",
      });
      setText(permissionNote, action === "denied" ? t("notify.denied") : action === "unsupported" ? t("notify.unsupported") : "");
    };
    sound.addEventListener("change", () => {
      update({ notificationSound: sound.checked });
      if (sound.checked) playTone(getSettings().notificationVolume);
      paintAlerts();
    });
    desktop.addEventListener("change", async () => {
      if (desktop.checked) {
        const permission = await requestNotificationPermission();
        if (permission !== "granted") {
          update({ notificationDesktop: false });
          desktop.checked = false;
          paintAlerts();
          return;
        }
      }
      update({ notificationDesktop: desktop.checked });
      paintAlerts();
    });
    volume.addEventListener("change", () => update({ notificationVolume: Number(volume.value) }));
    alertsCard.append(
      el("div", { class: "checkbox-row" }, [
        sound,
        el("label", { for: "notify-sound" }, [el("span", { text: t("notify.sound") })]),
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "notify-volume", text: t("notify.volume") }),
        volume,
      ]),
      el("div", { class: "checkbox-row" }, [
        desktop,
        el("label", { for: "notify-desktop" }, [el("span", { text: t("notify.desktop") })]),
      ]),
      permissionNote
    );
    appearancePanel.append(alertsCard);

    /* ----- hints ----- */
    const hintsCard = card("hints.title", "hints.note");
    const enabled = el("input", { type: "checkbox", id: "hints-enabled" });
    enabled.checked = getSettings().hintsEnabled !== false;
    enabled.addEventListener("change", () => update({ hintsEnabled: enabled.checked }));
    const resetButton = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("hints.reset"),
    });
    resetButton.addEventListener("click", () => {
      update({ seenHints: resetHints() });
      showToast(t("hints.resetDone"));
    });
    hintsCard.append(
      el("div", { class: "checkbox-row" }, [
        enabled,
        el("label", { for: "hints-enabled" }, [el("span", { text: t("hints.enabled") })]),
      ]),
      el("div", { class: "card-actions" }, [resetButton])
    );
    appearancePanel.append(hintsCard);
  }

  paintUsage().catch(() => {});
  paintAlerts();

  return {
    refresh() {
      paintUsage().catch(() => {});
      paintAlerts();
    },
    applyExport() {
      const stamp = new Date().toISOString().slice(0, 10);
      download(
        `switchyard-settings-${stamp}.json`,
        buildSettingsExport(getSettings(), loadPresets(area))
      );
    },
  };
}
