/**
 * Settings page: API keys, fallback order, model options, appearance and data.
 */
import { initLayout } from "./ui/layout.js";
import { clear, el, formatDate, qs, qsa, setText } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { confirmAction, promptText } from "./ui/dialog.js";
import { icon } from "./ui/icons.js";
import {
  MAX_CUSTOM_APIS,
  getProvider,
  providerCatalog,
  setCustomApis,
  statusLabel,
} from "./providers.js";
import { onThemeChange, readStoredTheme, setTheme } from "./theme.js";
import { createImageLibrary, importedImageRecord } from "./images-store.js";
import {
  FONT_SIZES,
  CHAT_WIDTHS,
  applyDisplay,
  normalizeDisplay,
  resetDisplay,
} from "./display.js";
import {
  LANGUAGES,
  LANGUAGE_CHOICE_AUTO,
  onLanguageChange,
  setLanguage,
  t,
  translateDocument,
} from "./i18n.js";
import * as api from "./api.js";
import {
  KEY_STORAGE_MODES,
  adoptLegacyCustomEndpoint,
  createChatStore,
  createCustomApiId,
  createJsonArea,
  createKeyVault,
  deleteAllData,
  exportAll,
  getLocalStorage,
  getSessionStorage,
  loadCooldowns,
  loadProviderConfigs,
  loadRejected,
  loadSettings,
  normalizeSettings,
  openChatDatabase,
  parseImport,
  saveCustomApis,
  saveProviderConfigs,
  saveSettings,
  ImportError,
} from "./storage.js";
import { coolingDown } from "./failover.js";
import { mountSettingsExtras } from "./settings-extras.js";
import { buildQuotaFields } from "./settings-quotas.js";
import { mountThresholdSettings } from "./settings-threshold.js";
import { THRESHOLD_EVENT } from "./auto-switch-threshold.js";
import { mountImageSettings } from "./settings-images.js";
import { APP_CONFIG } from "./config.js";
import { last4Of, markKeyChecked, maskKey, planRecheck, recheckProgress } from "./keymeta.js";
import { loadKeyMetaList, saveKeyMetaList } from "./storage.js";
import { TAB_EVENT, createTabSync } from "./multitab.js";
import { helpForError } from "./provider-help.js";
import { resolveModelChoice, pickImageModel } from "./model-suggestions.js";
import { IMAGE_PROVIDERS } from "./image-catalog.js";
import { MAX_NOTE_LENGTH, setNote } from "./provider-notes.js";
import { formatRelative } from "./i18n.js";
import { mountSettingsSafety } from "./settings-safety.js";
import { openSnapshotStore } from "./snapshots.js";
import { LINE_SPACINGS, LETTER_SPACINGS } from "./display.js";

const state = {
  area: null,
  sessionArea: null,
  tabs: null,
  vault: null,
  store: null,
  database: null,
  settings: null,
  configs: {},
  customApis: [],
  keys: {},
  cooldowns: {},
  rejected: [],
  keyMeta: {},
  recheck: null,
};

function providerStatus(providerId) {
  if (!state.keys[providerId]) return "not-configured";
  if (state.rejected.includes(providerId)) return "rejected";
  if (coolingDown(providerId, state.cooldowns)) return "cooling";
  return "ready";
}

function persistSettings() {
  state.settings = saveSettings(state.area, state.settings);
  if (state.tabs) state.tabs.post(TAB_EVENT.settings, {});
}

/* A provider whose key just tested valid also gets an image model, so it
   appears in Image mode without a second round of setup. Only providers
   that can make images are touched, only when no image model is saved
   yet, and a model the user already chose for images is never replaced. */
function assignImageModel(provider, listedModels) {
  const custom = Boolean(provider.isCustom) || String(provider.id).startsWith("custom:");
  const imageProvider = custom
    ? null
    : IMAGE_PROVIDERS.find((entry) => entry.id === provider.id) || null;
  if (!custom && !imageProvider) return;
  const defaults = imageProvider ? imageProvider.defaultModels : ["gpt-image-1"];
  const current = state.settings.imageModels
    ? state.settings.imageModels[provider.id]
    : "";
  if (typeof current === "string" && current.trim()) return;
  const model = pickImageModel(listedModels, defaults) || defaults[0];
  if (!model) return;
  state.settings = {
    ...state.settings,
    imageModels: { ...state.settings.imageModels, [provider.id]: model },
  };
  persistSettings();
  if (state.imageSettings) state.imageSettings.refresh();
}

function forgetKeyMeta(providerId) {
  const meta = loadKeyMetaList(state.area);
  delete meta[providerId];
  state.keyMeta = saveKeyMetaList(state.area, meta);
  if (state.tabs) state.tabs.post(TAB_EVENT.keyStatus, {});
}

function statusBadge(providerId) {
  const status = providerStatus(providerId);
  return el("span", {
    class: `badge badge-${status}`,
    text: statusLabel(status),
  });
}

function quotaBlock(provider) {
  const host = el("div", { class: "quota-host" });
  clear(host);
  host.append(
    buildQuotaFields({
      quota: state.settings.providerQuotas[provider.id],
      unit: "tokens",
      providerName: provider.id,
      onChange: (next) => {
        const quotas = { ...state.settings.providerQuotas };
        if (!next.tokenLimit) delete quotas[provider.id];
        else quotas[provider.id] = next;
        state.settings.providerQuotas = quotas;
        persistSettings();
      },
    }).element
  );
  return host;
}

function field(labelText, input, hint = null) {
  return el("div", { class: "field" }, [
    el("label", { class: "label", for: input.id, text: labelText }),
    input,
    hint ? el("p", { class: "field-hint", text: hint }) : null,
  ]);
}

async function refreshKeys() {
  try {
    state.keys = await state.vault.getKeys();
  } catch (error) {
    state.keys = {};
  }
}

function buildProviderCard(provider) {
  const customEntry = provider.isCustom
    ? state.customApis.find((item) => item.id === provider.id)
    : null;
  const config = customEntry || state.configs[provider.id] || {};
  /* Custom API ids contain a colon, which is not valid in a CSS selector. */
  const domId = provider.id.replace(/[^A-Za-z0-9_-]/g, "-");
  const keyInputId = `key-${domId}`;
  const modelInputId = `model-${domId}`;
  const contextInputId = `context-${domId}`;
  const baseInputId = `base-${domId}`;
  const stored = Boolean(state.keys[provider.id]);

  let badge = statusBadge(provider.id);
  const refreshBadge = () => {
    const next = statusBadge(provider.id);
    badge.replaceWith(next);
    badge = next;
  };
  const keyInput = el("input", {
    class: "input",
    type: "password",
    id: keyInputId,
    autocomplete: "off",
    spellcheck: false,
    maxlength: APP_CONFIG.maxKeyChars,
    placeholder: stored ? t("settings.keys.storedPlaceholder") : provider.keyHint,
    "aria-describedby": `${keyInputId}-hint`,
  });
  const revealButton = el("button", {
    class: "input-icon-btn",
    type: "button",
    "aria-label": t("settings.keys.show", { provider: provider.name }),
    title: t("settings.keys.showShort"),
    "aria-pressed": "false",
  });
  revealButton.append(icon("eye", { size: 15 }));
  revealButton.addEventListener("click", () => {
    const showing = keyInput.type === "text";
    keyInput.type = showing ? "password" : "text";
    clear(revealButton);
    revealButton.append(icon(showing ? "eye" : "eyeOff", { size: 15 }));
    const label = t(showing ? "settings.keys.show" : "settings.keys.hide", { provider: provider.name });
    revealButton.setAttribute("aria-label", label);
    revealButton.title = t(showing ? "settings.keys.showShort" : "settings.keys.hideShort");
    revealButton.setAttribute("aria-pressed", String(!showing));
  });

  const modelInput = el("input", {
    class: "input",
    type: "text",
    id: modelInputId,
    list: `models-${domId}`,
    maxlength: 128,
    value: config.model || provider.defaultModels[0] || "",
    autocomplete: "off",
  });
  const modelList = el(
    "datalist",
    { id: `models-${domId}` },
    provider.defaultModels.map((name) => el("option", { value: name }))
  );
  const contextInput = el("input", {
    class: "input",
    type: "number",
    id: contextInputId,
    min: APP_CONFIG.minContextWindow,
    max: APP_CONFIG.maxContextWindow,
    step: 1,
    value: String(config.contextWindow || provider.contextWindow),
  });

  const result = el("p", { class: "test-result", role: "status", "aria-live": "polite" });

  const saveButton = el("button", {
    class: "btn btn-primary",
    type: "button",
    text: stored ? t("settings.keys.saveChanges") : t("settings.keys.save"),
  });
  const testButton = el("button", {
    class: "btn",
    type: "button",
    text: t("settings.keys.test"),
  });
  const removeButton = el("button", {
    class: "btn btn-quiet",
    type: "button",
    text: t("settings.keys.remove"),
    disabled: !stored,
  });

  const customExtras = provider.isCustom ? [] : null;
  if (provider.isCustom) {
    const removeApiButton = el("button", {
      class: "btn btn-sm btn-danger-quiet",
      type: "button",
      text: t("settings.custom.removeApi"),
    });
    removeApiButton.addEventListener("click", async () => {
      const confirmed = await confirmAction({
        title: t("settings.custom.removeTitle", { provider: provider.name }),
        message: t("settings.custom.removeMessage"),
        confirmLabel: t("settings.custom.removeApi"),
        danger: true,
      });
      if (!confirmed) return;
      await state.vault.removeKey(provider.id).catch(() => {});
      forgetKeyMeta(provider.id);
      state.customApis = saveCustomApis(
        state.area,
        state.customApis.filter((item) => item.id !== provider.id)
      );
      setCustomApis(state.customApis);
      state.settings.fallbackOrder = state.settings.fallbackOrder.filter(
        (id) => id !== provider.id
      );
      persistSettings();
      await refreshKeys();
      renderProviderCards();
      renderFallbackList();
      renderPerModelOptions();
      showToast(t("settings.custom.removed", { provider: provider.name }));
    });
    customExtras.push(removeApiButton);
  }

  const card = el("article", { class: "card provider-card", "data-provider": provider.id }, [
    el("header", { class: "provider-head" }, [
      el("div", { class: "provider-title" }, [
        el("h2", { class: "provider-name", text: provider.name }),
        provider.freeTier
          ? el("span", { class: "provider-tier", text: t("badge.freeTier") })
          : null,
      ]),
      badge,
    ]),
    provider.keyPage
      ? el("p", { class: "provider-help" }, [
          providerHelpLink(provider.id, "keyPage"),
          providerHelpLink(provider.id, "billingPage"),
        ])
      : el("p", { class: "provider-help" }, [
          el("span", {
            class: "mono-note",
            text: provider.baseUrl || t("settings.keys.noBase"),
          }),
        ]),
    keyMetaLine(provider.id),
    el("div", { class: "field" }, [
      el("label", { class: "label", for: keyInputId, text: t("settings.keys.apiKey") }),
      el("div", { class: "input-affix" }, [keyInput, revealButton]),
      el("p", {
        class: "field-hint",
        id: `${keyInputId}-hint`,
        text: stored ? t("settings.keys.storedHint") : provider.keyHint,
      }),
    ]),
    el("div", { class: "field-row" }, [
      field(t("settings.keys.model"), modelInput, t("settings.keys.modelHint")),
      field(t("settings.keys.context"), contextInput, t("settings.keys.contextHint")),
    ]),
    quotaBlock(provider),
    modelList,
    provider.requiresBaseUrl
      ? field(
          t("settings.keys.base"),
          el("input", {
            class: "input",
            type: "url",
            id: baseInputId,
            maxlength: APP_CONFIG.maxBaseUrlChars,
            value: config.baseUrl || "",
            placeholder: "https://gateway.example.com/v1",
            autocomplete: "off",
          }),
          t("settings.keys.baseHint")
        )
      : null,
    el("div", { class: "card-actions" }, [
      saveButton,
      testButton,
      removeButton,
      ...(customExtras || []),
    ]),
    result,
  ]);

  const readConfig = () => ({
    model: modelInput.value.trim(),
    contextWindow: Number(contextInput.value),
    baseUrl: provider.requiresBaseUrl
      ? (document.getElementById(baseInputId)?.value || "").trim()
      : "",
  });

  const persistConfig = () => {
    const next = readConfig();
    if (provider.isCustom) {
      state.customApis = saveCustomApis(
        state.area,
        state.customApis.map((item) =>
          item.id === provider.id ? { ...item, ...next } : item
        )
      );
      setCustomApis(state.customApis);
      return;
    }
    state.configs[provider.id] = next;
    state.configs = saveProviderConfigs(state.area, state.configs);
  };

  saveButton.addEventListener("click", async () => {
    const value = keyInput.value.trim();
    if (value && value.length > APP_CONFIG.maxKeyChars) {
      setText(result, t("settings.keys.tooLong"));
      result.className = "test-result is-error";
      return;
    }
    persistConfig();
    if (value) {
      try {
        await state.vault.setKey(provider.id, value);
        state.keyMeta = saveKeyMetaList(state.area, {
          ...loadKeyMetaList(state.area),
          ...state.keyMeta,
          [provider.id]: { ...state.keyMeta[provider.id], last4: last4Of(value) },
        });
        keyInput.value = "";
        if (state.tabs) state.tabs.post(TAB_EVENT.keyStatus, {});
        showToast(t("settings.keys.saved", { provider: provider.name }));
      } catch (error) {
        setText(result, error.message || t("settings.keys.saveFailed"));
        result.className = "test-result is-error";
        return;
      }
    }
    await refreshKeys();
    refreshBadge();
  });

  testButton.addEventListener("click", async () => {
    const value = keyInput.value.trim() || state.keys[provider.id] || "";
    if (!value) {
      setText(result, t("settings.keys.enterFirst"));
      result.className = "test-result is-error";
      return;
    }
    if (provider.requiresBaseUrl && !readConfig().baseUrl) {
      setText(result, t("settings.keys.baseFirst"));
      result.className = "test-result is-error";
      return;
    }
    testButton.disabled = true;
    let assignedModel = "";
    let listedModels = [];
    try {
      /* Testing assigns the model: the provider's live list replaces an
         empty, retired or mistyped name, and a typed name the provider
         still lists is kept. A provider without a model list keeps the
         typed name and the test below runs exactly as before. */
      setText(result, t("settings.keys.findingModel"));
      result.className = "test-result";
      const listed = await api
        .fetchProviderModels({
          provider: provider.id,
          baseUrl: readConfig().baseUrl,
          key: value,
        })
        .catch(() => null);
      if (listed && Array.isArray(listed.models) && listed.models.length) {
        listedModels = listed.models;
        const choice = resolveModelChoice(
          modelInput.value,
          listed.models,
          listed.suggested
        );
        if (choice.changed) {
          modelInput.value = choice.model;
          assignedModel = choice.model;
        }
        clear(modelList);
        for (const name of listed.models) {
          modelList.append(el("option", { value: name }));
        }
      }
      setText(result, t("settings.keys.testing"));
      result.className = "test-result";
      const config = readConfig();
      const outcome = await api.testProviderKey({
        provider: provider.id,
        model: config.model,
        baseUrl: config.baseUrl,
        key: value,
      });
      const ok = outcome.status === "valid";
      result.textContent =
        ok && assignedModel
          ? `${outcome.message} ${t("settings.keys.modelAutoAssigned", { model: assignedModel })}`
          : outcome.message;
      result.className = `test-result ${ok ? "is-ok" : "is-error"}`;
      state.keyMeta = saveKeyMetaList(
        state.area,
        markKeyChecked(state.keyMeta, provider.id, ok ? "valid" : "invalid")
      );
      if (ok) {
        state.rejected = state.rejected.filter((id) => id !== provider.id);
        refreshBadge();
        assignImageModel(provider, listedModels);
      }
      if (!ok) {
        const kind = /quota|limit|balance|credit/i.test(outcome.message || "") ? "quota" : "key";
        const help = helpForError(provider.id, kind);
        if (help) result.append(" ", helpLinkElement(help, kind));
      }
      const metaLine = card.querySelector(".key-meta-line");
      if (metaLine) metaLine.replaceWith(keyMetaLine(provider.id));
    } catch (error) {
      result.textContent = t("settings.keys.testFailed");
      result.className = "test-result is-error";
    } finally {
      testButton.disabled = false;
    }
  });

  removeButton.addEventListener("click", async () => {
    const confirmed = await confirmAction({
      title: t("settings.keys.removeTitle", { provider: provider.name }),
      message: t("settings.keys.removeMessage"),
      confirmLabel: t("settings.keys.removeConfirm"),
      danger: true,
    });
    if (!confirmed) return;
    await state.vault.removeKey(provider.id);
    forgetKeyMeta(provider.id);
    state.rejected = state.rejected.filter((id) => id !== provider.id);
    await refreshKeys();
    setText(result, t("settings.keys.removed"));
    result.className = "test-result";
    refreshBadge();
    removeButton.disabled = true;
  });

  const noteField = el("textarea", {
    class: "input textarea note-input",
    id: `note-${domId}`,
    rows: 2,
    maxlength: MAX_NOTE_LENGTH,
    placeholder: t("provider.notes.placeholder"),
    value: (state.settings.providerNotes && state.settings.providerNotes[provider.id]) || "",
  });
  noteField.addEventListener("change", () => {
    state.settings.providerNotes = setNote(state.settings.providerNotes, provider.id, noteField.value);
    persistSettings();
    noteField.value = state.settings.providerNotes[provider.id] || noteField.value.trim();
  });
  card.append(
    el("div", { class: "field" }, [
      el("label", { class: "label", for: noteField.id, text: t("provider.notes.label") }),
      noteField,
      el("p", { class: "field-hint", text: t("provider.notes.hint") }),
    ])
  );

  const handleConfigChange = () => persistConfig();
  modelInput.addEventListener("change", handleConfigChange);
  contextInput.addEventListener("change", handleConfigChange);
  const baseInput = document.getElementById(baseInputId);
  if (baseInput) baseInput.addEventListener("change", handleConfigChange);

  return card;
}

function helpLinkElement(help, kind) {
  return el("a", {
    class: "link",
    href: help.href,
    target: "_blank",
    rel: "noopener noreferrer",
    text: t(kind === "quota" ? "provider.help.billingPage" : "provider.help.keyPage"),
  });
}

function providerHelpLink(providerId, field) {
  const kind = field === "billingPage" ? "quota" : "key";
  const help = helpForError(providerId, kind);
  if (!help) return null;
  return el("span", { class: "provider-help-links" }, [helpLinkElement(help, kind)]);
}

function keyMetaLine(providerId) {
  const meta = state.keyMeta[providerId];
  const parts = [];
  if (state.keys[providerId]) {
    parts.push(
      maskKey("", {
        last4: meta && meta.last4,
        hide: state.settings.hideKeyHint,
      })
    );
  }
  if (meta && meta.lastUsedAt) {
    parts.push(t("settings.keys.lastUsed", { when: formatRelative(meta.lastUsedAt) }));
  }
  if (meta && meta.lastCheckedAt) {
    parts.push(t("settings.keys.lastChecked", { when: formatRelative(meta.lastCheckedAt) }));
  }
  return el("p", {
    class: "key-meta-line",
    text: parts.length ? parts.join("  /  ") : t("settings.keys.neverUsed"),
  });
}

function renderRecheckBar() {
  const host = qs("#key-recheck");
  if (!host) return;
  clear(host);
  const ids = configuredEntries().map((entry) => entry.providerId);
  const status = el("p", { class: "field-hint", role: "status", "aria-live": "polite" });
  const button = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("settings.keys.recheck"),
    disabled: ids.length === 0 || Boolean(state.recheck),
  });
  const cancel = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("settings.keys.recheckCancel"),
    hidden: true,
  });
  button.addEventListener("click", async () => {
    state.recheck = { cancelled: false };
    button.disabled = true;
    cancel.hidden = false;
    const plan = planRecheck(ids);
    let done = 0;
    for (const step of plan) {
      if (state.recheck.cancelled) break;
      const provider = getProvider(step.providerId);
      const config = state.configs[step.providerId] || {};
      const key = state.keys[step.providerId] || "";
      setText(status, t("settings.keys.rechecking", { done: done + 1, total: plan.length }));
      if (key) {
        try {
          const outcome = await api.testProviderKey({
            provider: step.providerId,
            model: config.model || (provider && provider.defaultModels[0]) || "",
            baseUrl: config.baseUrl || (provider && provider.baseUrl) || "",
            key,
          });
          state.keyMeta = saveKeyMetaList(
            state.area,
            markKeyChecked(state.keyMeta, step.providerId, outcome.status === "valid" ? "valid" : "invalid")
          );
        } catch (error) {
          state.keyMeta = saveKeyMetaList(
            state.area,
            markKeyChecked(state.keyMeta, step.providerId, "invalid")
          );
        }
      }
      done += 1;
      const progress = recheckProgress(done, plan.length);
      setText(status, t("settings.keys.rechecking", { done: progress.done, total: progress.total }));
      if (step.delayMs) await new Promise((resolve) => window.setTimeout(resolve, step.delayMs));
    }
    const cancelled = state.recheck.cancelled;
    state.recheck = null;
    cancel.hidden = true;
    button.disabled = false;
    renderProviderCards();
    setText(status, t(cancelled ? "settings.keys.recheckCancelled" : "settings.keys.recheckDone", { count: done }));
  });
  cancel.addEventListener("click", () => {
    if (state.recheck) state.recheck.cancelled = true;
    cancel.disabled = true;
  });
  host.append(button, cancel, status);
}

function renderProviderCards() {
  const host = qs("#provider-cards");
  if (!host) return;
  clear(host);
  const catalog = providerCatalog();
  for (const provider of catalog) {
    if (provider.isCustom) continue;
    host.append(buildProviderCard(provider));
  }
  const customHost = qs("#custom-api-grid");
  const empty = qs("#custom-api-empty");
  if (customHost) {
    clear(customHost);
    const customs = catalog.filter((provider) => provider.isCustom);
    for (const provider of customs) customHost.append(buildProviderCard(provider));
    if (empty) empty.hidden = customs.length > 0;
  }
}

function bindCustomApiForm() {
  const form = qs("#custom-api-form");
  const openButton = qs("#custom-api-open");
  const cancelButton = qs("#custom-api-cancel");
  const errorNode = qs("#custom-api-error");
  if (!form || !openButton) return;

  const toggle = (show) => {
    form.hidden = !show;
    openButton.setAttribute("aria-expanded", String(show));
    if (show) {
      const nameInput = qs("#custom-api-name");
      if (nameInput) nameInput.focus();
    }
  };

  openButton.addEventListener("click", () => toggle(form.hidden));
  if (cancelButton) {
    cancelButton.addEventListener("click", () => {
      form.reset();
      setText(errorNode, "");
      toggle(false);
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (errorNode) setText(errorNode, "");
    const name = (qs("#custom-api-name")?.value || "").trim();
    const baseUrl = (qs("#custom-api-url")?.value || "").trim();
    let model = (qs("#custom-api-model")?.value || "").trim();
    let listedModels = [];
    const contextWindow = Number(qs("#custom-api-context")?.value) || 32000;
    const key = (qs("#custom-api-key")?.value || "").trim();
    if (!name) {
      setText(errorNode, t("settings.custom.nameRequired"));
      return;
    }
    if (!/^https:\/\/[^\s]+$/i.test(baseUrl)) {
      setText(errorNode, t("settings.custom.urlInvalid"));
      return;
    }
    if (state.customApis.length >= MAX_CUSTOM_APIS) {
      setText(errorNode, t("settings.custom.limit", { count: MAX_CUSTOM_APIS }));
      return;
    }
    if (state.customApis.some((item) => item.baseUrl === baseUrl)) {
      setText(errorNode, t("settings.custom.duplicate"));
      return;
    }
    const id = createCustomApiId();
    /* When a key is given at creation, ask the endpoint for its live
       models first, exactly like the card's Test connection does: a typed
       name the endpoint lists is kept, anything else is replaced by a
       working one, so the new card never starts with a dead model. */
    if (key) {
      const listed = await api
        .fetchProviderModels({ provider: "custom", baseUrl, key })
        .catch(() => null);
      if (listed && Array.isArray(listed.models) && listed.models.length) {
        listedModels = listed.models;
        model = resolveModelChoice(model, listed.models, listed.suggested).model;
      }
    }
    state.customApis = saveCustomApis(state.area, [
      ...state.customApis,
      { id, name, baseUrl, model, contextWindow },
    ]);
    setCustomApis(state.customApis);
    if (key) {
      try {
        await state.vault.setKey(id, key);
        state.keyMeta = saveKeyMetaList(state.area, {
          ...loadKeyMetaList(state.area),
          [id]: { last4: last4Of(key) },
        });
      } catch (error) {
        setText(errorNode, error.message || t("settings.keys.saveFailed"));
      }
    }
    await refreshKeys();
    /* The same live list also sets the custom API up for images, so it
       does not need a second visit to the Images tab. */
    if (key) assignImageModel({ id, isCustom: true }, listedModels);
    form.reset();
    toggle(false);
    renderProviderCards();
    renderFallbackList();
    renderPerModelOptions();
    showToast(t("settings.custom.added", { provider: name }));
  });
}

function configuredEntries() {
  return providerCatalog()
    .filter((provider) => state.keys[provider.id])
    .map((provider) => {
      const config = provider.isCustom ? provider : state.configs[provider.id] || {};
      return {
        providerId: provider.id,
        name: provider.name,
        model: config.model || provider.defaultModels[0] || "",
      };
    });
}

function orderedProviderIds() {
  const configured = configuredEntries().map((entry) => entry.providerId);
  const order = state.settings.fallbackOrder.filter((id) => configured.includes(id));
  for (const id of configured) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

function saveOrder(order) {
  state.settings.fallbackOrder = order;
  persistSettings();
  renderFallbackList();
}

function renderFallbackList() {
  const list = qs("#fallback-list");
  const empty = qs("#fallback-empty");
  if (!list) return;
  clear(list);
  const entries = configuredEntries();
  if (empty) empty.hidden = entries.length > 0;
  const order = orderedProviderIds();
  if (!state.settings.fallbackOrder.length) {
    state.settings.fallbackOrder = order;
    persistSettings();
  }
  order.forEach((providerId, index) => {
    const entry = entries.find((item) => item.providerId === providerId);
    if (!entry) return;
    const up = el("button", {
      class: "btn btn-icon",
      type: "button",
      "aria-label": t("settings.fallback.moveUp", { provider: entry.name }),
      disabled: index === 0,
    });
    up.append(icon("arrowUp", { size: 18 }));
    up.addEventListener("click", () => {
      const next = order.slice();
      [next[index - 1], next[index]] = [next[index], next[index - 1]];
      saveOrder(next);
    });
    const down = el("button", {
      class: "btn btn-icon",
      type: "button",
      "aria-label": t("settings.fallback.moveDown", { provider: entry.name }),
      disabled: index === order.length - 1,
    });
    down.append(icon("arrowDown", { size: 18 }));
    down.addEventListener("click", () => {
      const next = order.slice();
      [next[index + 1], next[index]] = [next[index], next[index + 1]];
      saveOrder(next);
    });
    const handle = el("span", { class: "drag-handle", "aria-hidden": "true", text: "::" });
    const item = el(
      "li",
      {
        class: "fallback-item",
        draggable: "true",
        "data-provider": providerId,
      },
      [
        handle,
        el("span", { class: "fallback-rank", text: String(index + 1) }),
        el("span", { class: "fallback-text" }, [
          el("strong", { text: entry.name }),
          el("span", { class: "fallback-model", text: entry.model }),
        ]),
        statusBadge(providerId),
        el("span", { class: "fallback-move" }, [up, down]),
      ]
    );
    item.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("text/plain", providerId);
      item.classList.add("is-dragging");
    });
    item.addEventListener("dragend", () => item.classList.remove("is-dragging"));
    item.addEventListener("dragover", (event) => {
      event.preventDefault();
      item.classList.add("is-drop-target");
    });
    item.addEventListener("dragleave", () => item.classList.remove("is-drop-target"));
    item.addEventListener("drop", (event) => {
      event.preventDefault();
      item.classList.remove("is-drop-target");
      const dragged = event.dataTransfer.getData("text/plain");
      if (!dragged || dragged === providerId) return;
      const next = order.filter((id) => id !== dragged);
      next.splice(next.indexOf(providerId), 0, dragged);
      saveOrder(next);
    });
    list.append(item);
  });
}

function renderFallbackSettings() {
  const autoSwitch = qs("#auto-switch");
  if (autoSwitch) {
    autoSwitch.checked = state.settings.autoSwitch;
    autoSwitch.addEventListener("change", () => {
      state.settings.autoSwitch = autoSwitch.checked;
      persistSettings();
    });
  }
  const cooldown = qs("#cooldown-minutes");
  if (cooldown) {
    cooldown.value = String(state.settings.cooldownMinutes);
    cooldown.addEventListener("change", () => {
      const value = Math.min(120, Math.max(0, Number(cooldown.value) || 0));
      state.settings.cooldownMinutes = value;
      cooldown.value = String(value);
      persistSettings();
    });
  }
  renderFallbackList();
}

function renderModelOptions() {
  const temperature = qs("#global-temperature");
  const maxTokens = qs("#global-max-tokens");
  const systemPrompt = qs("#global-system-prompt");
  if (temperature) {
    temperature.value = String(state.settings.globalOptions.temperature);
    temperature.addEventListener("change", () => {
      state.settings.globalOptions.temperature = Math.min(
        2,
        Math.max(0, Number(temperature.value) || 0)
      );
      persistSettings();
      renderPerModelOptions();
    });
  }
  if (maxTokens) {
    maxTokens.value = String(state.settings.globalOptions.maxTokens);
    maxTokens.addEventListener("change", () => {
      state.settings.globalOptions.maxTokens = Math.round(
        Math.min(32000, Math.max(1, Number(maxTokens.value) || 1))
      );
      persistSettings();
      renderPerModelOptions();
    });
  }
  if (systemPrompt) {
    systemPrompt.value = state.settings.globalOptions.systemPrompt;
    systemPrompt.addEventListener("change", () => {
      state.settings.globalOptions.systemPrompt = systemPrompt.value.slice(0, 16000);
      persistSettings();
    });
  }
  renderPerModelOptions();
}

function renderPerModelOptions() {
  const host = qs("#per-model-options");
  const empty = qs("#per-model-empty");
  if (!host) return;
  clear(host);
  const entries = configuredEntries();
  if (empty) empty.hidden = entries.length > 0;
  for (const entry of entries) {
    const override = state.settings.perModelOptions[entry.providerId] || {};
    const temperature = el("input", {
      class: "input",
      type: "number",
      min: 0,
      max: 2,
      step: 0.1,
      id: `override-temperature-${entry.providerId}`,
      value: Number.isFinite(override.temperature) ? String(override.temperature) : "",
      placeholder: String(state.settings.globalOptions.temperature),
    });
    const maxTokens = el("input", {
      class: "input",
      type: "number",
      min: 1,
      max: 32000,
      step: 1,
      id: `override-tokens-${entry.providerId}`,
      value: Number.isFinite(override.maxTokens) ? String(override.maxTokens) : "",
      placeholder: String(state.settings.globalOptions.maxTokens),
    });
    const prompt = el("textarea", {
      class: "input textarea",
      id: `override-prompt-${entry.providerId}`,
      rows: 3,
      maxlength: 16000,
      placeholder: t("settings.model.overridePlaceholder"),
      value: override.systemPrompt || "",
    });
    const update = () => {
      const next = {};
      if (temperature.value.trim() !== "") next.temperature = Number(temperature.value);
      if (maxTokens.value.trim() !== "") next.maxTokens = Math.round(Number(maxTokens.value));
      if (prompt.value.trim() !== "") next.systemPrompt = prompt.value.slice(0, 16000);
      if (Object.keys(next).length === 0) {
        delete state.settings.perModelOptions[entry.providerId];
      } else {
        state.settings.perModelOptions[entry.providerId] = next;
      }
      persistSettings();
    };
    temperature.addEventListener("change", update);
    maxTokens.addEventListener("change", update);
    prompt.addEventListener("change", update);

    host.append(
      el("details", { class: "override" }, [
        el("summary", { class: "override-summary" }, [
          el("strong", { text: entry.name }),
          el("span", { class: "override-model", text: entry.model }),
        ]),
        el("div", { class: "field-row" }, [
          field(t("settings.model.temperature"), temperature),
          field(t("settings.model.maxTokens"), maxTokens),
        ]),
        el("div", { class: "field" }, [
          el("label", { class: "label", for: prompt.id, text: t("settings.model.providerSystem") }),
          prompt,
        ]),
      ])
    );
  }
}

function renderAppearance() {
  const radios = qsa('input[name="theme-choice"]');
  for (const radio of radios) {
    radio.checked = radio.value === state.settings.theme;
    radio.onchange = () => {
      if (!radio.checked) return;
      state.settings.theme = radio.value;
      persistSettings();
      setTheme(radio.value);
    };
  }
  renderDisplaySettings();
  renderReadingControls();
  renderLanguageSetting();
  renderReplyLanguageSetting();
}

function updateDisplay(patch) {
  state.settings = { ...state.settings, ...patch };
  persistSettings();
  applyDisplay(state.settings);
  renderDisplaySettings();
}

function renderDisplaySettings() {
  const display = normalizeDisplay(state.settings);
  const fontSelect = qs("#display-font-size");
  if (fontSelect) {
    clear(fontSelect);
    for (const step of FONT_SIZES) {
      fontSelect.append(
        el("option", { value: step, text: t(`settings.display.font.${step}`) })
      );
    }
    fontSelect.value = display.fontSize;
    fontSelect.onchange = () => updateDisplay({ fontSize: fontSelect.value });
  }
  const widthSelect = qs("#display-chat-width");
  if (widthSelect) {
    clear(widthSelect);
    for (const step of CHAT_WIDTHS) {
      widthSelect.append(
        el("option", { value: step, text: t(`settings.display.width.${step}`) })
      );
    }
    widthSelect.value = display.chatWidth;
    widthSelect.onchange = () => updateDisplay({ chatWidth: widthSelect.value });
  }
  const compact = qs("#display-compact");
  if (compact) {
    compact.checked = display.compact;
    compact.onchange = () => updateDisplay({ compact: compact.checked });
  }
  const previewMeta = qs("#display-preview-meta");
  if (previewMeta) previewMeta.textContent = t("chat.message.assistant");
  const previewText = qs("#display-preview-message");
  if (previewText) previewText.textContent = t("settings.display.previewMessage");
}

function renderReadingControls() {
  const panel = qs("#panel-appearance");
  if (!panel) return;
  let host = qs("#reading-controls", panel);
  if (!host) {
    host = el("section", { class: "card", id: "reading-controls" });
    panel.append(host);
  }
  clear(host);
  const display = normalizeDisplay(state.settings);
  host.append(el("h2", { text: t("settings.reading.title") }));
  const lineSelect = el("select", { class: "input", id: "display-line-spacing" });
  for (const step of LINE_SPACINGS) {
    lineSelect.append(el("option", { value: step, text: t(`settings.reading.line.${step}`) }));
  }
  lineSelect.value = display.lineSpacing;
  lineSelect.addEventListener("change", () => updateDisplay({ lineSpacing: lineSelect.value }));
  const letterSelect = el("select", { class: "input", id: "display-letter-spacing" });
  for (const step of LETTER_SPACINGS) {
    letterSelect.append(el("option", { value: step, text: t(`settings.reading.letter.${step}`) }));
  }
  letterSelect.value = display.letterSpacing;
  letterSelect.addEventListener("change", () => updateDisplay({ letterSpacing: letterSelect.value }));
  const preview = el("p", { class: "display-preview-message", id: "reading-preview" });
  preview.textContent = t("settings.display.previewMessage");
  const toggles = [
    ["showTimestamps", t("settings.reading.timestamps"), t("settings.reading.timestampsHint")],
    ["hideKeyHint", t("settings.keys.hideHint"), t("settings.keys.hideHintNote")],
    ["keyWarning", t("settings.reading.keyWarning"), t("settings.reading.keyWarningHint")],
  ];
  host.append(
    el("div", { class: "field-row" }, [
      field(t("settings.reading.lineSpacing"), lineSelect),
      field(t("settings.reading.letterSpacing"), letterSelect),
    ]),
    preview,
    ...toggles.map(([key, label, hint]) => {
      const input = el("input", { type: "checkbox", id: `setting-${key}` });
      input.checked = state.settings[key] !== false;
      input.addEventListener("change", () => {
        state.settings[key] = input.checked;
        persistSettings();
      });
      return el("div", { class: "checkbox-row" }, [
        input,
        el("label", { for: `setting-${key}` }, [
          el("span", { text: label }),
          el("span", { class: "field-hint", text: hint }),
        ]),
      ]);
    })
  );
}

function renderReplyLanguageSetting() {
  const select = qs("#reply-language");
  if (!select) return;
  clear(select);
  select.append(
    el("option", { value: LANGUAGE_CHOICE_AUTO, text: t("settings.replyLanguage.auto") })
  );
  for (const language of LANGUAGES) {
    select.append(el("option", { value: language.code, text: language.nativeName }));
  }
  select.value = state.settings.replyLanguage || LANGUAGE_CHOICE_AUTO;
  select.onchange = () => {
    state.settings.replyLanguage = select.value;
    persistSettings();
    renderReplyLanguageSetting();
    showToast(t("settings.replyLanguage.changed"));
  };
}

function renderLanguageSetting() {
  const select = qs("#display-language");
  if (!select) return;
  clear(select);
  select.append(
    el("option", { value: LANGUAGE_CHOICE_AUTO, text: t("settings.language.auto") })
  );
  for (const language of LANGUAGES) {
    select.append(el("option", { value: language.code, text: language.nativeName }));
  }
  select.value = state.settings.language || LANGUAGE_CHOICE_AUTO;
  select.onchange = () => {
    state.settings.language = select.value;
    persistSettings();
    setLanguage(select.value, { area: state.area });
    renderLanguageSetting();
    /* replyLanguage is untouched here on purpose: interface language
       changes must never change the language of a chat. */
    showToast(t("settings.language.changed"));
  };
}

async function changeStorageMode(mode, radios) {
  if (mode === state.settings.keyStorageMode) return;
  if (mode === "passphrase") {
    const passphrase = await promptText({
      title: t("settings.data.encryptTitle"),
      label: t("settings.data.encryptLabel"),
      confirmLabel: t("settings.data.encryptConfirm"),
      maxLength: 200,
    });
    if (!passphrase) {
      renderStorageMode();
      return;
    }
    try {
      await state.vault.setMode("passphrase", passphrase);
      state.settings.keyStorageMode = "passphrase";
      persistSettings();
      showToast(t("settings.data.encrypted"));
    } catch (error) {
      showToast(error.message || t("settings.data.modeFailed"), { kind: "warn" });
      renderStorageMode();
      return;
    }
  } else if (mode === "session") {
    try {
      await state.vault.setMode("session");
      state.settings.keyStorageMode = "session";
      persistSettings();
      showToast(t("settings.data.sessionSaved"));
    } catch (error) {
      showToast(error.message || t("settings.data.modeFailed"), { kind: "warn" });
      renderStorageMode();
      return;
    }
  } else {
    try {
      await state.vault.setMode("local");
      state.settings.keyStorageMode = "local";
      persistSettings();
      showToast(t("settings.data.localSaved"));
    } catch (error) {
      showToast(error.message || t("settings.data.modeFailed"), { kind: "warn" });
      renderStorageMode();
      return;
    }
  }
  await refreshKeys();
  renderProviderCards();
  renderStorageMode();
  if (radios) radios.forEach((radio) => radio.blur());
}

function renderStorageMode() {
  const radios = qsa('input[name="storage-mode"]');
  for (const radio of radios) {
    radio.checked = radio.value === state.settings.keyStorageMode;
    radio.onchange = () => {
      if (radio.checked) changeStorageMode(radio.value, radios);
    };
  }
  const panel = qs("#passphrase-panel");
  if (panel) panel.hidden = state.settings.keyStorageMode !== "passphrase";
  const status = qs("#passphrase-status");
  if (status) {
    if (state.settings.keyStorageMode !== "passphrase") {
      setText(status, "");
    } else if (state.vault.isLocked()) {
      setText(status, t("settings.data.unlockStatusLocked"));
    } else {
      setText(status, t("settings.data.unlockStatusReady"));
    }
  }
  const unlockButton = qs("#passphrase-unlock");
  if (unlockButton) {
    unlockButton.disabled = state.settings.keyStorageMode !== "passphrase";
  }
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

function bindDataActions() {
  const unlockButton = qs("#passphrase-unlock");
  if (unlockButton) {
    unlockButton.addEventListener("click", async () => {
      const input = qs("#passphrase-input");
      const status = qs("#passphrase-status");
      if (!input || !input.value) {
        if (status) setText(status, t("settings.data.enterPassphrase"));
        return;
      }
      try {
        await state.vault.unlock(input.value);
        input.value = "";
        await refreshKeys();
        renderProviderCards();
        renderStorageMode();
        showToast(t("settings.data.unlocked"));
      } catch (error) {
        if (status) setText(status, error.message || t("settings.data.wrongPassphrase"));
      }
    });
  }

  const exportButton = qs("#export-all");
  if (exportButton) {
    exportButton.addEventListener("click", async () => {
      const chats = await state.store.list();
      const payload = exportAll({ chats, settings: state.settings });
      const stamp = new Date().toISOString().slice(0, 10);
      download(`switchyard-export-${stamp}.json`, payload);
      showToast(t("settings.data.exported", { count: chats.length }));
    });
  }

  const importInput = qs("#import-file");
  if (importInput) {
    importInput.addEventListener("change", async () => {
      const file = importInput.files && importInput.files[0];
      if (!file) return;
      if (file.size > APP_CONFIG.maxImportBytes) {
        showToast(t("settings.data.importTooBig"), { kind: "warn" });
        importInput.value = "";
        return;
      }
      try {
        const text = await file.text();
        const { chats, settings, images } = parseImport(text);
        /* Validate the display fields from the file without changing them. */
        if (settings) normalizeSettings(settings);
        if (images.length) {
          const library = createImageLibrary({ database: state.database });
          for (const image of images) await library.add(await importedImageRecord(image));
        }
        const count = await state.store.importMany(chats);
        showToast(t("settings.data.imported", { count }));
      } catch (error) {
        const message =
          error instanceof ImportError ? error.message : t("settings.data.importFailed");
        showToast(message, { kind: "warn" });
      } finally {
        importInput.value = "";
      }
    });
  }

  const deleteButton = qs("#delete-all");
  if (deleteButton) {
    deleteButton.addEventListener("click", async () => {
      const confirmed = await confirmAction({
        title: t("settings.data.deleteConfirmTitle"),
        message: t("settings.data.deleteConfirmMessage"),
        confirmLabel: t("settings.data.deleteConfirm"),
        danger: true,
      });
      if (!confirmed) return;
      const snapshots = await openSnapshotStore();
      if (state.tabs) state.tabs.post(TAB_EVENT.deleted, {});
      await deleteAllData({
        local: state.area,
        session: state.sessionArea,
        database: state.database,
        vault: state.vault,
        snapshotStore: snapshots,
      });
      showToast(t("settings.data.deleteDone"));
      window.setTimeout(() => window.location.assign("/"), 800);
    });
  }
}

function activateTab(name, { updateHash = true } = {}) {
  const tabs = qsa(".tab");
  for (const tab of tabs) {
    const selected = tab.dataset.tab === name;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    const panel = qs(`#panel-${tab.dataset.tab}`);
    if (panel) panel.hidden = !selected;
  }
  if (updateHash) {
    const map = {
      keys: "api-keys",
      fallback: "fallback-order",
      model: "model-options",
      images: "images",
      appearance: "appearance",
      data: "data-privacy",
      shortcuts: "shortcuts",
    };
    window.history.replaceState({}, "", `#${map[name] || "api-keys"}`);
  }
}

function bindTabs() {
  const tabs = qsa(".tab");
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => activateTab(tab.dataset.tab));
    tab.addEventListener("keydown", (event) => {
      const index = tabs.indexOf(tab);
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        next.focus();
        activateTab(next.dataset.tab);
      }
    });
  });
  const hash = window.location.hash.replace("#", "");
  const map = {
    "api-keys": "keys",
    "fallback-order": "fallback",
    "model-options": "model",
    images: "images",
    appearance: "appearance",
    "data-privacy": "data",
    shortcuts: "shortcuts",
  };
  activateTab(map[hash] || "keys", { updateHash: false });
}

async function init() {
  state.area = createJsonArea(getLocalStorage());
  state.sessionArea = createJsonArea(getSessionStorage());
  state.settings = loadSettings(state.area);
  initLayout({ area: state.area, hooks: { getStore: () => state.store } });
  const storedTheme = readStoredTheme(state.area);
  state.settings.theme = ["light", "dark", "contrast", "system"].includes(storedTheme)
    ? storedTheme
    : state.settings.theme;
  state.configs = loadProviderConfigs(state.area);
  state.customApis = adoptLegacyCustomEndpoint(state.area, state.configs);
  setCustomApis(state.customApis);
  state.cooldowns = loadCooldowns(state.area);
  state.rejected = loadRejected(state.area);
  state.vault = createKeyVault({
    local: state.area,
    session: state.sessionArea,
    mode: state.settings.keyStorageMode,
  });
  state.tabs = createTabSync({
    onEvent: async (event) => {
      if (!event || !event.type) return;
      if (event.type === TAB_EVENT.deleted) {
        window.location.reload();
        return;
      }
      if (event.type === TAB_EVENT.settings) {
        state.settings = loadSettings(state.area);
        window.dispatchEvent(
          new CustomEvent("switchyard:settings", { detail: { settings: state.settings } })
        );
        setTheme(state.settings.theme, { persist: false });
        applyDisplay(state.settings);
        renderAppearance();
        renderStorageMode();
        renderModelOptions();
        renderFallbackSettings();
        if (state.safety) state.safety.refresh();
        return;
      }
      if (event.type === TAB_EVENT.keyStatus) {
        state.keyMeta = loadKeyMetaList(state.area);
        await refreshKeys();
        renderProviderCards();
      }
    },
  });
  state.keyMeta = loadKeyMetaList(state.area);
  state.database = await openChatDatabase();
  state.store = createChatStore({ area: state.area, database: state.database });
  await refreshKeys();

  mountSettingsExtras({
    area: state.area,
    vault: state.vault,
    getSettings: () => state.settings,
    update: (patch) => {
      state.settings = { ...state.settings, ...patch };
      persistSettings();
    },
    renderStorageMode,
  });
  bindTabs();
  renderRecheckBar();
  renderProviderCards();
  bindCustomApiForm();
  renderFallbackSettings();
  renderModelOptions();
  renderAppearance();
  renderStorageMode();
  bindDataActions();
  /*
   * The header slider writes straight to storage, so this page has to reread
   * the value it set. Without this the card keeps showing the old percent and
   * a later save from anywhere on this page would write that old value back.
   * Registered before the card so the card rebuilds from fresh settings.
   */
  window.addEventListener(THRESHOLD_EVENT, () => {
    state.settings = loadSettings(state.area);
    window.dispatchEvent(
      new CustomEvent("switchyard:settings", { detail: { settings: state.settings } })
    );
  });
  mountThresholdSettings({
    host: qs("#threshold-settings"),
    getSettings: () => state.settings,
    update: (patch) => {
      state.settings = { ...state.settings, ...patch };
      persistSettings();
    },
  });
  state.imageSettings = mountImageSettings({
    area: state.area,
    vault: state.vault,
    getSettings: () => state.settings,
    update: (patch) => {
      state.settings = { ...state.settings, ...patch };
      persistSettings();
      renderFallbackSettings();
    },
    database: state.database,
    chats: await state.store.list(),
  });
  const snapshotStore = await openSnapshotStore();
  const safety = mountSettingsSafety({
    area: state.area,
    getSettings: () => state.settings,
    update: (patch) => {
      state.settings = { ...state.settings, ...patch };
      persistSettings();
      applyDisplay(state.settings);
    },
    store: state.store,
    snapshotStore,
  });
  state.safety = safety;
  setTheme(state.settings.theme, { persist: true });
  onThemeChange((choice) => {
    state.settings.theme = choice;
    persistSettings();
    renderAppearance();
  });

  const exportNote = qs("#export-note");
  setText(
    exportNote,
    t("settings.data.exportNote", {
      size: Math.round(APP_CONFIG.maxImportBytes / (1024 * 1024)),
    })
  );

  const resetButton = qs("#display-reset");
  if (resetButton) {
    resetButton.addEventListener("click", () => {
      const values = resetDisplay();
      state.settings = { ...state.settings, ...values };
      persistSettings();
      applyDisplay(state.settings);
      renderDisplaySettings();
      showToast(t("settings.display.resetDone"));
    });
  }

  onLanguageChange(() => {
    translateDocument();
    renderDisplaySettings();
    renderLanguageSetting();
    renderReplyLanguageSetting();
    renderProviderCards();
    renderFallbackList();
    renderPerModelOptions();
    renderReadingControls();
    renderRecheckBar();
    if (state.imageSettings) state.imageSettings.refresh();
    setText(
      qs("#export-note"),
      t("settings.data.exportNote", {
        size: Math.round(APP_CONFIG.maxImportBytes / (1024 * 1024)),
      })
    );
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}

export { getProvider, KEY_STORAGE_MODES, formatDate };
