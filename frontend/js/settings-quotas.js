/**
 * The optional local quota fields on a provider card.
 *
 * A quota is never sent anywhere. It stores a limit, a period, a reset time
 * and the count this browser has seen, which gives the threshold a second
 * honest usage source when a provider reports no rate limit headers.
 */
import { clear, el } from "./ui/dom.js";
import { t } from "./i18n.js";
import {
  QUOTA_PERIODS,
  QUOTA_PERIOD_KEYS,
  normalizeQuota,
  quotaUsage,
} from "./usage.js";

export function buildQuotaFields({ quota, unit = "tokens", providerName = "", onChange } = {}) {
  const value = normalizeQuota(quota || {}, { unit });
  const root = el("fieldset", { class: "quota-fields" });
  root.append(
    el("legend", {
      class: "label",
      text: t(unit === "images" ? "settings.quota.legendImages" : "settings.quota.legend"),
    })
  );

  const limit = el("input", {
    class: "input",
    type: "number",
    min: "0",
    step: "1",
    inputmode: "numeric",
    id: `quota-limit-${providerName.replace(/[^A-Za-z0-9_-]/g, "-")}`,
    value: value.tokenLimit > 0 ? String(value.tokenLimit) : "",
    placeholder: t("settings.quota.none"),
  });
  const period = el(
    "select",
    { class: "input" },
    QUOTA_PERIODS.map((id) =>
      el("option", { value: id, text: t(QUOTA_PERIOD_KEYS[id]) })
    )
  );
  period.value = value.period;
  const reset = el("input", {
    class: "input",
    type: "time",
    value: value.resetTime,
  });
  const used = el("p", { class: "field-hint quota-used" });
  const paintUsed = () => {
    const usage = quotaUsage(value);
    used.textContent = usage
      ? t(unit === "images" ? "settings.quota.usedImages" : "settings.quota.used", {
          used: usage.used,
          limit: usage.limit,
          percent: Math.round(usage.percent),
        })
      : t("settings.quota.notSet");
  };
  paintUsed();

  const push = (patch) => {
    const next = normalizeQuota({ ...value, ...patch }, { unit });
    Object.assign(value, next);
    paintUsed();
    if (onChange) onChange(next);
  };

  limit.addEventListener("change", () => {
    push({ tokenLimit: Math.max(0, Math.round(Number(limit.value) || 0)) });
  });
  period.addEventListener("change", () => push({ period: period.value }));
  reset.addEventListener("change", () => push({ resetTime: reset.value }));

  const resetButton = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("settings.quota.reset"),
  });
  resetButton.addEventListener("click", () => push({ usedTokens: 0, periodStart: Date.now() }));

  const resetField = el("div", { class: "field" }, [
    el("label", { class: "label", text: t("settings.quota.resetTime") }),
    reset,
    el("p", { class: "field-hint", text: t("settings.quota.resetHint") }),
  ]);
  const paintResetVisibility = () => {
    resetField.hidden = value.period === "minute" || value.period === "hour";
  };
  paintResetVisibility();
  period.addEventListener("change", paintResetVisibility);

  root.append(
    el("div", { class: "field-row" }, [
      el("div", { class: "field" }, [
        el("label", { class: "label", text: t(unit === "images" ? "settings.quota.limitImages" : "settings.quota.limit") }),
        limit,
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", text: t("settings.quota.period") }),
        period,
      ]),
    ]),
    resetField,
    used,
    el("div", { class: "card-actions" }, [resetButton])
  );

  return {
    element: root,
    value: () => value,
    paint() {
      limit.value = value.tokenLimit > 0 ? String(value.tokenLimit) : "";
      period.value = value.period;
      reset.value = value.resetTime;
      paintResetVisibility();
      paintUsed();
    },
  };
}
