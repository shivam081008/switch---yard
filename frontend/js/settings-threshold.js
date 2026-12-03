/**
 * The Settings copy of the automatic switch threshold: the same value as the
 * header slider, plus a number field for an exact percent.
 */
import { clear, el } from "./ui/dom.js";
import { t } from "./i18n.js";
import { clampThreshold } from "./usage.js";
import { THRESHOLD_EVENT } from "./auto-switch-threshold.js";

export function mountThresholdSettings({ host, getSettings, update } = {}) {
  if (!host) return null;

  const build = () => {
    clear(host);
    const value = clampThreshold(getSettings().autoSwitchThresholdPercent);
    const range = el("input", {
      class: "auto-switch-range settings-range",
      type: "range",
      id: "settings-threshold-range",
      min: "1",
      max: "100",
      step: "1",
      value: String(value),
    });
    const number = el("input", {
      class: "input threshold-number",
      type: "number",
      id: "settings-threshold-number",
      min: "1",
      max: "100",
      step: "1",
      inputmode: "numeric",
      value: String(value),
    });
    const output = el("output", {
      class: "auto-switch-value",
      for: "settings-threshold-range",
      text: t("autoSwitch.value", { percent: value }),
    });
    const hint = el("p", { class: "field-hint", text: t("autoSwitch.settingsHint") });
    const explanation = el("p", { class: "muted", text: t("autoSwitch.explanation") });

    const paint = (next, { save = true } = {}) => {
      const percent = clampThreshold(next);
      range.value = String(percent);
      number.value = String(percent);
      range.setAttribute("aria-valuetext", t("autoSwitch.valueText", { percent }));
      output.textContent = t("autoSwitch.value", { percent });
      if (save) {
        update({ autoSwitchThresholdPercent: percent });
        window.dispatchEvent(
          new CustomEvent(THRESHOLD_EVENT, { detail: { percent, source: "settings" } })
        );
      }
    };

    range.addEventListener("input", () => paint(range.value, { save: false }));
    range.addEventListener("change", () => paint(range.value));
    number.addEventListener("change", () => paint(number.value));
    for (const input of [range, number]) {
      input.addEventListener("keydown", (event) => {
        if (event.key === "PageUp" || event.key === "PageDown") {
          event.preventDefault();
          paint(Number(input.value) + (event.key === "PageUp" ? 10 : -10));
        }
      });
    }

    host.append(
      el("div", { class: "card", id: "threshold-card" }, [
        el("h2", { text: t("autoSwitch.settingsTitle") }),
        el("div", { class: "threshold-row" }, [
          el("label", { class: "label", for: "settings-threshold-range", text: t("autoSwitch.label") }),
          range,
          output,
          el("div", { class: "threshold-exact" }, [
            el("label", { class: "sr-only", for: "settings-threshold-number", text: t("autoSwitch.exact") }),
            number,
            el("span", { text: t("autoSwitch.percent") }),
          ]),
        ]),
        hint,
        explanation,
      ])
    );
  };

  build();
  const sync = (event) => {
    if (event && event.detail && event.detail.source === "settings") return;
    build();
  };
  window.addEventListener(THRESHOLD_EVENT, sync);
  window.addEventListener("switchyard:settings", sync);
  return { element: host, refresh: build };
}
