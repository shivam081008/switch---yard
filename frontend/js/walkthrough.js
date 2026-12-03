/**
 * First run walkthrough.
 *
 * A focused panel, not a tour with arrows over the page. It walks a new user
 * from picking a provider to a saved key and a first draft in the message box.
 * Progress survives a reload through session storage; the key itself is held
 * in memory only until the user finishes.
 */
import { t } from "./i18n.js";
import { providerCatalog } from "./providers.js";
import { clear, el } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { showToast } from "./ui/toast.js";
import { last4Of } from "./keymeta.js";
import * as api from "./api.js";
import {
  ACTIVE_MODEL_KEY,
  createJsonArea,
  createKeyVault,
  getLocalStorage,
  getSessionStorage,
  loadKeyMetaList,
  loadProviderConfigs,
  loadSettings,
  saveKeyMetaList,
  saveProviderConfigs,
  saveSettings,
} from "./storage.js";

export const WALKTHROUGH_PROGRESS_KEY = "switchyard.walkthrough.progress";
export const TOTAL_STEPS = 6;

let active = null;

function providersForStep() {
  return providerCatalog()
    .filter((provider) => !provider.isCustom)
    .slice()
    .sort((left, right) => Number(right.freeTier) - Number(left.freeTier));
}

function readProgress(sessionArea) {
  const raw = sessionArea.get(WALKTHROUGH_PROGRESS_KEY, null);
  if (!raw || typeof raw !== "object") return null;
  const step = Number(raw.step);
  if (!Number.isInteger(step) || step < 1 || step > TOTAL_STEPS) return null;
  const providerId = typeof raw.providerId === "string" ? raw.providerId : "";
  if (!providerId) return null;
  return { step, providerId, model: typeof raw.model === "string" ? raw.model : "" };
}

function writeProgress(sessionArea, progress) {
  sessionArea.set(WALKTHROUGH_PROGRESS_KEY, {
    step: progress.step,
    providerId: progress.providerId,
    model: progress.model,
  });
}

/** True when the walkthrough has not been finished or skipped and no key exists. */
export async function shouldShowWalkthrough({ area, vault }) {
  const settings = loadSettings(area);
  if (settings.walkthroughDone) return false;
  try {
    const keys = await vault.getKeys();
    return Object.keys(keys).length === 0;
  } catch (error) {
    return false;
  }
}

function makePanel() {
  const dialog = el("dialog", {
    class: "dialog walkthrough-dialog",
    id: "walkthrough-dialog",
    "aria-labelledby": "walkthrough-title",
    "aria-describedby": "walkthrough-progress",
  });
  const body = el("div", { class: "walkthrough-body" });
  const heading = el("h2", { class: "dialog-title", id: "walkthrough-title", tabindex: "-1" });
  const progress = el("p", { class: "walkthrough-progress", id: "walkthrough-progress" });
  const footer = el("div", { class: "walkthrough-actions" });
  const skip = el("button", { class: "btn btn-quiet btn-sm", type: "button", text: t("walkthrough.skip") });
  const back = el("button", { class: "btn btn-sm", type: "button", text: t("walkthrough.back") });
  const next = el("button", { class: "btn btn-primary btn-sm", type: "button", text: t("walkthrough.next") });
  const close = el(
    "button",
    { class: "icon-btn walkthrough-close", type: "button", "aria-label": t("walkthrough.close"), title: t("walkthrough.close") },
    [icon("close", { size: 16 })]
  );
  footer.append(skip, el("span", { class: "walkthrough-nav" }, [back, next]));
  dialog.append(
    el("div", { class: "walkthrough-head" }, [heading, close]),
    progress,
    body,
    footer
  );
  return { dialog, body, heading, progress, skip, back, next, close };
}

/**
 * Open the walkthrough. Everything it needs can be supplied; otherwise it
 * builds its own storage area and key vault from the browser.
 */
export function openWalkthrough({
  area = createJsonArea(getLocalStorage()),
  sessionArea = createJsonArea(getSessionStorage()),
  vault = null,
  settings = null,
  onFinish = null,
  documentRef = document,
} = {}) {
  if (active) return active;
  const doc = documentRef;
  const currentSettings = settings || loadSettings(area);
  const keyVault =
    vault ||
    createKeyVault({
      local: area,
      session: sessionArea,
      mode: currentSettings.keyStorageMode,
    });

  const previousFocus = doc.activeElement;
  const nodes = makePanel();
  const state = {
    step: 1,
    providerId: "",
    model: "",
    key: "",
    tested: false,
    skippedTest: false,
    finished: false,
  };

  const resumed = readProgress(sessionArea);
  const providers = providersForStep();
  if (resumed && providers.some((provider) => provider.id === resumed.providerId)) {
    state.step = Math.max(1, resumed.step);
    state.providerId = resumed.providerId;
    state.model = resumed.model;
  } else {
    const first = providers[0];
    if (first) {
      state.providerId = first.id;
      state.model = first.defaultModels[0] || "";
    }
  }

  function provider() {
    return providers.find((entry) => entry.id === state.providerId) || providers[0] || null;
  }

  function closePanel({ restoreFocus = true } = {}) {
    if (!active) return;
    active = null;
    if (typeof nodes.dialog.close === "function") nodes.dialog.close();
    nodes.dialog.remove();
    if (restoreFocus && previousFocus && typeof previousFocus.focus === "function") {
      previousFocus.focus();
    }
    doc.removeEventListener("keydown", onKeydown, true);
  }

  function markDone() {
    currentSettings.walkthroughDone = true;
    saveSettings(area, currentSettings);
    sessionArea.remove(WALKTHROUGH_PROGRESS_KEY);
  }

  function skip() {
    state.finished = true;
    markDone();
    closePanel();
    showToast(t("walkthrough.skipped"));
  }

  async function finish({ openSettings = false } = {}) {
    const entry = provider();
    const target = entry ? entry.id : state.providerId;
    let saved = false;
    if (target && state.key) {
      try {
        await keyVault.setKey(target, state.key);
        saveKeyMetaList(area, {
          ...loadKeyMetaList(area),
          [target]: { last4: last4Of(state.key) },
        });
        saved = true;
      } catch (error) {
        showToast(t("walkthrough.keyFailed"), { kind: "warn" });
      }
    }
    if (target && state.model) {
      const configs = loadProviderConfigs(area);
      const existing = configs[target] || {};
      saveProviderConfigs(area, {
        ...configs,
        [target]: {
          model: state.model,
          contextWindow: existing.contextWindow || (entry ? entry.contextWindow : 32000),
          baseUrl: existing.baseUrl || "",
        },
      });
    }
    if (target) area.set(ACTIVE_MODEL_KEY, target);
    markDone();
    state.finished = true;
    closePanel({ restoreFocus: !openSettings });
    if (saved && entry) showToast(t("walkthrough.keySaved", { provider: entry.name }));
    if (openSettings) {
      window.location.assign("/settings#api-keys");
      return;
    }
    const input = doc.querySelector("#composer-input");
    if (input && !input.value.trim()) {
      input.value = t("walkthrough.step6.prompt");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    }
    onFinish && onFinish({ providerId: target, tested: state.tested });
  }

  function stepContent() {
    clear(nodes.body);
    nodes.body.dataset.step = String(state.step);
    const entry = provider();
    if (state.step === 1) {
      nodes.body.append(
        el("p", { class: "walkthrough-text", text: t("walkthrough.step1.body") }),
        el("ul", { class: "walkthrough-points" }, [
          el("li", { text: t("walkthrough.step1.point1") }),
          el("li", { text: t("walkthrough.step1.point2") }),
          el("li", { text: t("walkthrough.step1.point3") }),
        ])
      );
      return;
    }
    if (state.step === 2) {
      nodes.body.append(
        el("p", { class: "walkthrough-text", text: t("walkthrough.step2.body") })
      );
      const fieldset = el("fieldset", { class: "walkthrough-fieldset" }, [
        el("legend", { class: "sr-only", text: t("walkthrough.step2.title") }),
      ]);
      for (const candidate of providers) {
        const id = `walkthrough-provider-${candidate.id}`;
        const radio = el("input", {
          type: "radio",
          name: "walkthrough-provider",
          id,
          value: candidate.id,
          checked: candidate.id === state.providerId,
        });
        radio.addEventListener("change", () => {
          if (!radio.checked) return;
          state.providerId = candidate.id;
          state.model = candidate.defaultModels[0] || "";
          state.tested = false;
          state.skippedTest = false;
          state.key = "";
          writeProgress(sessionArea, state);
          render();
        });
        fieldset.append(
          el("label", { class: "walkthrough-provider", for: id }, [
            radio,
            el("span", { class: "walkthrough-provider-text" }, [
              el("strong", { text: candidate.name }),
              candidate.freeTier
                ? el("span", { class: "provider-tier", text: t("badge.freeTier") })
                : null,
            ]),
          ])
        );
      }
      nodes.body.append(
        fieldset,
        el("p", { class: "field-hint", text: t("walkthrough.step2.note") })
      );
      return;
    }
    if (state.step === 3 && entry) {
      nodes.body.append(
        el("p", { class: "walkthrough-text", text: t("walkthrough.step3.body") }),
        el("p", {}, [
          el(
            "a",
            {
              class: "btn btn-primary",
              href: entry.keyPage,
              target: "_blank",
              rel: "noopener noreferrer",
              text: t("walkthrough.step3.open", { provider: entry.name }),
            },
            []
          ),
        ]),
        el("p", { class: "field-hint", text: t("walkthrough.step3.hint") })
      );
      return;
    }
    if (state.step === 4 && entry) {
      const keyInput = el("input", {
        class: "input",
        type: "password",
        id: "walkthrough-key",
        autocomplete: "off",
        spellcheck: false,
        maxlength: 500,
        value: state.key,
        "aria-describedby": "walkthrough-key-hint",
      });
      const modelInput = el("input", {
        class: "input",
        type: "text",
        id: "walkthrough-model",
        autocomplete: "off",
        maxlength: 128,
        value: state.model || entry.defaultModels[0] || "",
      });
      const result = el("p", { class: "test-result", role: "status", "aria-live": "polite" });
      const testButton = el("button", {
        class: "btn btn-sm",
        type: "button",
        text: t("walkthrough.step4.test"),
      });
      const skipTest = el("button", {
        class: "btn btn-quiet btn-sm",
        type: "button",
        text: t("walkthrough.step4.skipTest"),
      });
      keyInput.addEventListener("input", () => {
        state.key = keyInput.value;
        state.tested = false;
      });
      modelInput.addEventListener("change", () => {
        state.model = modelInput.value.trim();
        writeProgress(sessionArea, state);
      });
      skipTest.addEventListener("click", () => {
        state.skippedTest = true;
        result.textContent = "";
        result.className = "test-result";
        nodes.next.disabled = false;
        blockedHint.hidden = true;
      });
      testButton.addEventListener("click", async () => {
        const value = keyInput.value.trim();
        if (!value) {
          result.textContent = t("walkthrough.step4.enterKey");
          result.className = "test-result is-error";
          return;
        }
        testButton.disabled = true;
        result.textContent = t("walkthrough.step4.testing");
        result.className = "test-result";
        try {
          const outcome = await api.testProviderKey({
            provider: entry.id,
            model: modelInput.value.trim() || entry.defaultModels[0] || "",
            baseUrl: "",
            key: value,
          });
          if (outcome.status === "valid") {
            state.key = value;
            state.model = modelInput.value.trim() || entry.defaultModels[0] || "";
            state.tested = true;
            state.skippedTest = false;
            result.textContent = t("walkthrough.step4.valid", { provider: entry.name });
            result.className = "test-result is-ok";
          } else if (outcome.status === "rate_limited") {
            result.textContent = t("walkthrough.step4.rateLimited");
            result.className = "test-result is-error";
            state.tested = true;
            state.key = value;
            state.skippedTest = false;
          } else {
            result.textContent = t("walkthrough.step4.invalid");
            result.className = "test-result is-error";
          }
        } catch (error) {
          result.textContent = t("walkthrough.step4.error");
          result.className = "test-result is-error";
        } finally {
          testButton.disabled = false;
          nodes.next.disabled = !canAdvance();
          blockedHint.hidden = canAdvance();
        }
      });
      const blockedHint = el("p", {
        class: "field-hint",
        text: t("walkthrough.step4.blocked"),
      });
      blockedHint.hidden = canAdvance();
      nodes.next.disabled = !canAdvance();
      nodes.body.append(
        el("p", { class: "walkthrough-text", text: t("walkthrough.step4.body") }),
        el("div", { class: "field" }, [
          el("label", { class: "label", for: "walkthrough-key", text: t("walkthrough.step4.key") }),
          keyInput,
          el("p", { class: "field-hint", id: "walkthrough-key-hint", text: entry.keyHint }),
        ]),
        el("div", { class: "field" }, [
          el("label", { class: "label", for: "walkthrough-model", text: t("walkthrough.step4.model") }),
          modelInput,
        ]),
        el("div", { class: "walkthrough-test" }, [testButton, skipTest]),
        result,
        blockedHint
      );
      return;
    }
    if (state.step === 5) {
      nodes.body.append(
        el("p", { class: "walkthrough-text", text: t("walkthrough.step5.body") }),
        el("p", { class: "field-hint", text: t("walkthrough.step5.hint") })
      );
      return;
    }
    nodes.body.append(
      el("p", {
        class: "walkthrough-text",
        text: t("walkthrough.step6.body", { provider: entry ? entry.name : "" }),
      }),
      el("p", { class: "walkthrough-prompt" }, [
        el("span", { class: "walkthrough-prompt-label", text: t("chat.composer.label") }),
        el("span", { class: "walkthrough-prompt-text", text: t("walkthrough.step6.prompt") }),
      ])
    );
  }

  function canAdvance() {
    if (state.step !== 4) return true;
    return state.tested || state.skippedTest;
  }

  function render({ keepFocus = true } = {}) {
    if (!active && nodes.dialog.parentNode === null) return;
    nodes.heading.textContent = t(`walkthrough.step${state.step}.title`);
    nodes.progress.textContent = t("walkthrough.progress", {
      step: state.step,
      total: TOTAL_STEPS,
    });
    stepContent();
    nodes.back.disabled = state.step === 1;
    nodes.back.hidden = state.step === 1;
    const last = state.step === TOTAL_STEPS;
    nodes.next.textContent = last ? t("walkthrough.finish") : t("walkthrough.next");
    nodes.next.disabled = !canAdvance();
    if (state.step === 5) {
      const entry = provider();
      nodes.body.append(
        el("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("walkthrough.step5.add"),
          on: { click: () => finish({ openSettings: true }) },
        })
      );
    }
  }

  function go(delta) {
    const next = Math.min(TOTAL_STEPS, Math.max(1, state.step + delta));
    if (next === state.step) return;
    state.step = next;
    writeProgress(sessionArea, state);
    render();
    nodes.heading.focus();
  }

  function onKeydown(event) {
    if (!active) return;
    if (event.key === "Escape") {
      event.preventDefault();
      skip();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      nodes.dialog.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((node) => !node.hidden);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && doc.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && doc.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  nodes.next.addEventListener("click", () => {
    if (!canAdvance()) return;
    if (state.step === TOTAL_STEPS) {
      finish();
      return;
    }
    go(1);
  });
  nodes.back.addEventListener("click", () => go(-1));
  nodes.skip.addEventListener("click", () => skip());
  nodes.close.addEventListener("click", () => skip());
  nodes.dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    skip();
  });

  doc.body.append(nodes.dialog);
  if (typeof nodes.dialog.showModal === "function") nodes.dialog.showModal();
  else nodes.dialog.setAttribute("open", "open");
  active = { dialog: nodes.dialog, state, doc, onKeydown };
  doc.addEventListener("keydown", onKeydown, true);
  render();
  nodes.heading.focus();
  if (resumed && resumed.step > 1) showToast(t("walkthrough.resumed"));

  return active;
}

export function isWalkthroughOpen() {
  return Boolean(active);
}

export function closeWalkthrough() {
  if (!active) return;
  const { dialog, doc, onKeydown } = active;
  active = null;
  if (doc && typeof onKeydown === "function") {
    doc.removeEventListener("keydown", onKeydown, true);
  }
  if (typeof dialog.close === "function") dialog.close();
  dialog.remove();
}
