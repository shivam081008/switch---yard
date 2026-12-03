/**
 * The small usage readout beside the model picker.
 *
 * It always shows a text label and a thin bar, never colour alone, and the
 * tooltip lists every source with its value and last update time. When the user
 * picks a model by hand the readout says so and offers one click to resume
 * automatic switching.
 */
import { clear, el } from "./ui/dom.js";
import { formatTime, t } from "./i18n.js";
import { SOURCE_LABEL_KEYS, usageLines } from "./usage.js";

export function createUsageReadout({ host } = {}) {
  if (!host) return null;
  const label = el("span", { class: "usage-label" });
  const fill = el("span", { class: "usage-fill", "aria-hidden": "true" });
  const value = el("span", { class: "usage-value" });
  const source = el("span", { class: "usage-source" });
  const resume = el("button", {
    class: "btn btn-sm btn-quiet usage-resume",
    type: "button",
    hidden: true,
  });
  const chip = el(
    "div",
    {
      class: "usage-chip",
      id: "usage-readout",
      role: "status",
      "aria-live": "polite",
      "aria-atomic": "true",
    },
    [label, el("span", { class: "usage-bar", "aria-hidden": "true" }, [fill]), value, source, resume]
  );
  host.append(chip);

  let onResume = null;

  resume.addEventListener("click", () => {
    if (onResume) onResume();
  });

  function setManual(manual, handler = null) {
    onResume = handler;
    chip.classList.toggle("is-manual", Boolean(manual));
    resume.hidden = !manual;
    resume.textContent = t("usage.resumeAutomatic");
    resume.title = t("usage.manualHint");
  }

  function update(report) {
    if (!report) {
      chip.hidden = true;
      return;
    }
    chip.hidden = false;
    const percent = report.known ? Math.round(report.percent) : null;
    label.textContent = report.unit === "images" ? t("usage.imagesLabel") : t("usage.label");
    value.textContent =
      percent === null
        ? t("usage.unknownShort")
        : report.unit === "images" && report.used !== undefined && report.limit
          ? `${report.used} / ${report.limit}`
          : t("usage.value", { percent });
    fill.style.width = percent === null ? "0%" : `${Math.max(0, Math.min(100, percent))}%`;
    chip.dataset.level = percent === null ? "unknown" : percent >= 90 ? "critical" : percent >= 70 ? "high" : "ok";
    source.textContent = report.known
      ? t(SOURCE_LABEL_KEYS[report.source] || SOURCE_LABEL_KEYS.quota)
      : t("usage.unknown");
    const lines = usageLines(report);
    const detail = lines.length
      ? lines
          .map((entry) =>
            t("usage.tooltipLine", {
              source: t(entry.sourceLabelKey),
              percent: entry.percent,
              used: entry.used,
              limit: entry.limit,
              when: entry.updatedAt ? formatTime(entry.updatedAt) : t("usage.notYet"),
            })
          )
          .join("\n")
      : t("usage.unknownHint");
    chip.title = detail;
    chip.setAttribute("aria-label", `${label.textContent}: ${value.textContent}. ${detail}`);
  }

  return {
    element: chip,
    update,
    setManual,
    clear() {
      clear(chip);
    },
  };
}
