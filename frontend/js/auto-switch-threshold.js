/**
 * The header control for the automatic switch threshold.
 *
 * One value is stored in settings and shared by every page. The range keeps
 * every integer from 1 to 100, announces changes politely and always accepts
 * input, exactly like the Settings copy of the control. When automatic
 * switching is off or fewer than two text providers have a key, the tooltip
 * says why the value has no effect yet, but the value can still be set.
 */
import { clear, el, qs } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { promptText } from "./ui/dialog.js";
import { showToast } from "./ui/toast.js";
import { t } from "./i18n.js";
import { PROVIDERS } from "./providers.js";
import {
  createJsonArea,
  createKeyVault,
  getSessionStorage,
  loadSettings,
  saveSettings,
} from "./storage.js";
import { clampThreshold } from "./usage.js";

export const THRESHOLD_EVENT = "switchyard:threshold";

const TEXT_PROVIDER_IDS = new Set(
  PROVIDERS.filter((provider) => provider.id !== "custom").map((provider) => provider.id)
);

function isTextProviderKey(providerId) {
  return (
    TEXT_PROVIDER_IDS.has(providerId) ||
    providerId === "custom" ||
    String(providerId).startsWith("custom:")
  );
}

async function configuredTextProviders(area, settings) {
  try {
    const vault = createKeyVault({
      local: area,
      session: createJsonArea(getSessionStorage()),
      mode: settings.keyStorageMode,
    });
    if (vault.isLocked()) return -1;
    const keys = await vault.getKeys();
    return Object.keys(keys).filter(isTextProviderKey).length;
  } catch (error) {
    return -1;
  }
}

export function thresholdsEqual(left, right) {
  return clampThreshold(left) === clampThreshold(right);
}

/** Save one threshold and let every page know. */
export function setThreshold(area, value, { notify = true } = {}) {
  const percent = clampThreshold(value);
  const current = loadSettings(area);
  const next = saveSettings(area, { ...current, autoSwitchThresholdPercent: percent });
  if (notify && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(THRESHOLD_EVENT, { detail: { percent, settings: next } })
    );
    window.dispatchEvent(
      new CustomEvent("switchyard:settings", { detail: { settings: next } })
    );
  }
  return percent;
}

/** Ask for an exact number, used by the command registry. */
export async function promptThreshold(area) {
  const current = loadSettings(area).autoSwitchThresholdPercent;
  const answer = await promptText({
    title: t("autoSwitch.promptTitle"),
    label: t("autoSwitch.promptLabel"),
    value: String(current),
    confirmLabel: t("autoSwitch.promptConfirm"),
    maxLength: 3,
  });
  if (answer === null || answer === undefined) return null;
  const value = Number(String(answer).replace(/[^\d]/g, ""));
  if (!Number.isFinite(value) || value < 1 || value > 100) {
    showToast(t("autoSwitch.invalid"), { kind: "warn" });
    return null;
  }
  setThreshold(area, value);
  showToast(t("autoSwitch.set", { percent: clampThreshold(value) }));
  return clampThreshold(value);
}

/**
 * Build the control inside the given header slot. Safe to call again after the
 * header is rebuilt for a language change.
 */
export function mountThresholdControl({ host, area, documentRef = document } = {}) {
  if (!host || !area) return null;
  clear(host);
  const doc = documentRef;

  const labelId = "auto-switch-label";
  const output = el("output", {
    class: "auto-switch-value",
    id: "auto-switch-value",
    for: "auto-switch-range",
  });
  const range = el("input", {
    class: "auto-switch-range",
    type: "range",
    id: "auto-switch-range",
    min: "1",
    max: "100",
    step: "1",
    "aria-labelledby": labelId,
  });
  const label = el("span", {
    class: "auto-switch-label",
    id: labelId,
    text: t("autoSwitch.label"),
  });
  const body = el("div", { class: "auto-switch-body" }, [label, range, output]);

  const mobileRange = el("input", {
    class: "auto-switch-range",
    type: "range",
    id: "auto-switch-range-mobile",
    min: "1",
    max: "100",
    step: "1",
    "aria-label": t("autoSwitch.label"),
  });
  const mobileOutput = el("output", {
    class: "auto-switch-value",
    for: "auto-switch-range-mobile",
  });
  const popover = el(
    "div",
    {
      class: "auto-switch-popover",
      id: "auto-switch-popover",
      role: "group",
      "aria-label": t("autoSwitch.label"),
      hidden: true,
    },
    [
      el("span", { class: "auto-switch-popover-title", text: t("autoSwitch.label") }),
      mobileRange,
      mobileOutput,
    ]
  );
  const openButton = el(
    "button",
    {
      class: "icon-btn auto-switch-open",
      type: "button",
      "aria-expanded": "false",
      "aria-controls": "auto-switch-popover",
      "aria-label": t("autoSwitch.open"),
      title: t("autoSwitch.open"),
    },
    [icon("sliders", { size: 16 })]
  );
  const announce = el("p", {
    class: "sr-only",
    role: "status",
    "aria-live": "polite",
    "aria-atomic": "true",
  });

  const root = el("div", { class: "auto-switch", id: "auto-switch-control" }, [
    body,
    openButton,
    popover,
    announce,
  ]);
  host.append(root);

  let percent = loadSettings(area).autoSwitchThresholdPercent;
  let saveTimer = 0;
  let announceTimer = 0;

  const paintValue = (value) => {
    percent = clampThreshold(value);
    for (const input of [range, mobileRange]) {
      input.value = String(percent);
      input.setAttribute("aria-valuetext", t("autoSwitch.valueText", { percent }));
    }
    output.textContent = t("autoSwitch.value", { percent });
    mobileOutput.textContent = t("autoSwitch.value", { percent });
    root.dataset.percent = String(percent);
  };

  const scheduleSave = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      setThreshold(area, percent);
    }, 250);
  };

  const queueAnnouncement = () => {
    window.clearTimeout(announceTimer);
    announceTimer = window.setTimeout(() => {
      announce.textContent = t("autoSwitch.announce", { percent });
    }, 500);
  };

  /*
   * A reason here is a hint, never a lock: the value can always be set, the
   * same way the Settings copy of this control behaves.
   */
  const applyHint = (reason, providers) => {
    const tooltip = reason
      ? reason === "off"
        ? t("autoSwitch.disabledOff")
        : t("autoSwitch.disabledSingle", { count: providers })
      : t("autoSwitch.tooltip");
    for (const input of [range, mobileRange]) {
      input.title = tooltip;
      input.setAttribute("aria-description", tooltip);
    }
    root.classList.remove("is-disabled");
    openButton.title = tooltip;
    openButton.setAttribute("aria-label", `${t("autoSwitch.open")}. ${tooltip}`);
  };

  const refreshHint = async () => {
    const settings = loadSettings(area);
    if (!settings.autoSwitch) {
      applyHint("off", 0);
      return;
    }
    const providers = await configuredTextProviders(area, settings);
    if (providers < 0) applyHint("", 0);
    else if (providers < 2) applyHint("single", providers);
    else applyHint("", providers);
  };

  const step = (delta) => {
    paintValue(percent + delta);
    queueAnnouncement();
    scheduleSave();
  };

  for (const input of [range, mobileRange]) {
    input.addEventListener("input", () => {
      paintValue(input.value);
      queueAnnouncement();
      scheduleSave();
    });
    input.addEventListener("change", () => {
      paintValue(input.value);
      setThreshold(area, percent);
      announce.textContent = t("autoSwitch.announce", { percent });
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "PageUp" || event.key === "PageDown") {
        event.preventDefault();
        step(event.key === "PageUp" ? 10 : -10);
      } else if (event.key === "Home") {
        event.preventDefault();
        paintValue(1);
        queueAnnouncement();
        scheduleSave();
      } else if (event.key === "End") {
        event.preventDefault();
        paintValue(100);
        queueAnnouncement();
        scheduleSave();
      }
    });
  }

  const closePopover = ({ restore = false } = {}) => {
    popover.hidden = true;
    root.classList.remove("is-open");
    openButton.setAttribute("aria-expanded", "false");
    if (restore) openButton.focus();
  };

  openButton.addEventListener("click", () => {
    const open = popover.hidden;
    popover.hidden = !open;
    root.classList.toggle("is-open", open);
    openButton.setAttribute("aria-expanded", String(open));
    if (open) mobileRange.focus();
  });
  popover.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePopover({ restore: true });
    }
  });
  doc.addEventListener("pointerdown", (event) => {
    if (popover.hidden) return;
    if (!root.contains(event.target)) closePopover();
  });

  const sync = (event) => {
    const value =
      event && event.detail && event.detail.percent !== undefined
        ? event.detail.percent
        : loadSettings(area).autoSwitchThresholdPercent;
    paintValue(value);
    refreshHint();
  };
  window.addEventListener(THRESHOLD_EVENT, sync);
  window.addEventListener("switchyard:settings", () => {
    paintValue(loadSettings(area).autoSwitchThresholdPercent);
    refreshHint();
  });
  window.addEventListener("storage", () => {
    paintValue(loadSettings(area).autoSwitchThresholdPercent);
    refreshHint();
  });

  paintValue(percent);
  refreshHint();
  return {
    element: root,
    value: () => percent,
    refresh: refreshHint,
    set(value) {
      paintValue(value);
      setThreshold(area, percent);
    },
    openPrompt: () => promptThreshold(area),
  };
}

/** Find the control on the current page, for command hooks. */
export function currentThresholdControl(documentRef = document) {
  const node = qs("#auto-switch-control", documentRef);
  return node ? node : null;
}
