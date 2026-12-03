/**
 * The Images tab in Settings: keys and models for image providers, their local
 * quota, the separate image fallback order and local storage limits.
 *
 * Image bytes never leave this browser except for the download the user asks
 * for; this page only edits settings and the key vault.
 */
import { clear, el, qs } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { showToast } from "./ui/toast.js";
import { confirmAction } from "./ui/dialog.js";
import { t } from "./i18n.js";
import { IMAGE_PROVIDERS, imageModelName } from "./image-catalog.js";
import {
  createImageLibrary,
  exportImageRecords,
  imageFilename,
  imageStorageReport,
} from "./images-store.js";
import { testImageKey } from "./images-api.js";
import { fetchProviderModels } from "./api.js";
import { resolveModelChoice } from "./model-suggestions.js";
import { getProvider } from "./providers.js";
import { loadProviderConfigs, saveProviderConfigs } from "./storage.js";
import { buildQuotaFields } from "./settings-quotas.js";
import { exportAll } from "./storage.js";

function mb(bytes) {
  return Math.round((Number(bytes) / (1024 * 1024)) * 10) / 10;
}

/* A key that just tested valid for images also gets a chat model, so the
   provider appears in Chat without a second round of setup. Only when no
   chat model is saved yet, and only for providers that also do chat; the
   single Custom image endpoint has no matching chat card and is skipped. */
async function assignTextModel({ area, provider, key }) {
  if (provider.id === "custom") return;
  const textProvider = getProvider(provider.id);
  if (!textProvider) return;
  const configs = loadProviderConfigs(area);
  const existing = configs[provider.id];
  if (existing && typeof existing.model === "string" && existing.model.trim()) return;
  let model = "";
  const listed = await fetchProviderModels({
    provider: provider.id,
    key,
    kind: "text",
  }).catch(() => null);
  if (listed && Array.isArray(listed.models) && listed.models.length) {
    model = resolveModelChoice(
      existing ? existing.model : "",
      listed.models,
      listed.suggested
    ).model;
  }
  if (!model) model = textProvider.defaultModels[0] || "";
  if (!model) return;
  saveProviderConfigs(area, {
    ...configs,
    [provider.id]: {
      model,
      contextWindow: existing ? existing.contextWindow : textProvider.contextWindow,
      baseUrl: existing ? existing.baseUrl : "",
    },
  });
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${mb(value)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

export function mountImageSettings({
  area,
  vault,
  getSettings,
  update,
  database = null,
  chats = [],
}) {
  const panel = qs("#panel-images");
  if (!panel) return;

  const keysHost = qs("#image-provider-cards", panel);
  const orderHost = qs("#image-order-list", panel);
  const orderEmpty = qs("#image-order-empty", panel);
  const storageHost = qs("#image-storage", panel);
  let keys = {};

  const settings = () => getSettings();
  const persist = (patch) => update(patch);

  async function refreshKeys() {
    try {
      keys = await vault.getKeys();
    } catch (error) {
      keys = {};
    }
  }

  function statusBadge(id) {
    const status = keys[id] ? "ready" : "not-configured";
    return el("span", {
      class: `badge badge-${status}`,
      text: t(status === "ready" ? "settings.images.saved" : "settings.images.notSaved"),
    });
  }

  function imageCard(provider) {
    const stored = Boolean(keys[provider.id]);
    const modelInput = el("input", {
      class: "input",
      type: "text",
      id: `image-model-${provider.id}`,
      list: `image-models-${provider.id}`,
      maxlength: 128,
      autocomplete: "off",
      value: imageModelName(settings(), provider.id),
    });
    modelInput.addEventListener("change", () => {
      const models = { ...settings().imageModels };
      if (modelInput.value.trim()) models[provider.id] = modelInput.value.trim().slice(0, 128);
      else delete models[provider.id];
      persist({ imageModels: models });
    });
    const modelList = el(
      "datalist",
      { id: `image-models-${provider.id}` },
      provider.defaultModels.map((name) => el("option", { value: name }))
    );

    const keyInput = el("input", {
      class: "input",
      type: "password",
      id: `image-key-${provider.id}`,
      autocomplete: "off",
      spellcheck: false,
      maxlength: 500,
      placeholder: stored ? t("settings.keys.storedPlaceholder") : t("settings.images.keyPlaceholder"),
    });

    const status = el("p", { class: "test-result", role: "status", "aria-live": "polite" });
    const save = el("button", {
      class: "btn btn-primary btn-sm",
      type: "button",
      text: t("settings.keys.save"),
    });
    save.addEventListener("click", async () => {
      const value = keyInput.value.trim();
      if (!value) {
        status.textContent = t("settings.images.keyEmpty");
        return;
      }
      try {
        await vault.setKey(provider.id, value);
        keyInput.value = "";
        await refreshKeys();
        render();
        showToast(t("settings.images.keySaved", { provider: provider.name }));
      } catch (error) {
        status.textContent = error.message || t("settings.keys.saveFailed");
      }
    });

    const remove = el("button", {
      class: "btn btn-sm btn-quiet",
      type: "button",
      text: t("settings.keys.remove"),
      disabled: !stored,
    });
    remove.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("settings.images.removeTitle", { provider: provider.name }),
        message: t("settings.images.removeMessage"),
        confirmLabel: t("settings.keys.remove"),
        danger: true,
      });
      if (!ok) return;
      await vault.removeKey(provider.id).catch(() => {});
      await refreshKeys();
      render();
      showToast(t("settings.images.keyRemoved", { provider: provider.name }));
    });

    const test = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("settings.keys.test"),
      disabled: !stored,
    });
    test.addEventListener("click", async () => {
      const key = await vault.getKey(provider.id).catch(() => "");
      if (!key) {
        status.textContent = t("settings.images.keyEmpty");
        return;
      }
      /* Testing assigns the image model first: the provider's live list
         replaces an empty, retired or mistyped name, and a typed name the
         provider still lists is kept. Listing models is a free read and
         generates no image; the generation below still asks first when
         it would cost credits. */
      let assignedModel = "";
      if (provider.listsModels) {
        const listed = await fetchProviderModels({
          provider: provider.id,
          baseUrl: provider.requiresBaseUrl ? qs("#image-base-custom")?.value.trim() : null,
          key,
          kind: "image",
        }).catch(() => null);
        if (listed && Array.isArray(listed.models) && listed.models.length) {
          const choice = resolveModelChoice(
            modelInput.value.trim() || imageModelName(settings(), provider.id),
            listed.models,
            listed.suggested
          );
          if (choice.changed) {
            assignedModel = choice.model;
            modelInput.value = choice.model;
            const models = { ...settings().imageModels };
            models[provider.id] = choice.model;
            persist({ imageModels: models });
          }
          clear(modelList);
          for (const name of listed.models) {
            modelList.append(el("option", { value: name }));
          }
        }
      }
      try {
        let result = await testImageKey({
          provider: provider.id,
          model: modelInput.value.trim() || imageModelName(settings(), provider.id),
          baseUrl: provider.requiresBaseUrl ? qs("#image-base-custom")?.value.trim() : null,
          key,
        });
        if (result.status === "cost") {
          const ok = await confirmAction({
            title: t("settings.images.testTitle"),
            message: t("settings.images.testCost"),
            confirmLabel: t("settings.images.testConfirm"),
          });
          if (!ok) return;
          result = await testImageKey({
            provider: provider.id,
            model: modelInput.value.trim() || imageModelName(settings(), provider.id),
            baseUrl: provider.requiresBaseUrl ? qs("#image-base-custom")?.value.trim() : null,
            key,
            confirm: true,
          });
        }
        status.textContent =
          result.status === "valid" && assignedModel
            ? `${result.message || t("settings.images.testDone")} ${t("settings.images.modelAutoAssigned", { model: assignedModel })}`
            : result.message || t("settings.images.testDone");
        if (result.status === "valid") {
          await assignTextModel({ area, provider, key });
        }
      } catch (error) {
        status.textContent = error.message || t("settings.images.testFailed");
      }
    });

    const quotaHost = el("div");
    const paintQuota = () => {
      clear(quotaHost);
      quotaHost.append(
        buildQuotaFields({
          quota: settings().imageQuotas[provider.id],
          unit: "images",
          providerName: provider.id,
          onChange: (next) => {
            const quotas = { ...settings().imageQuotas };
            if (!next.tokenLimit) delete quotas[provider.id];
            else quotas[provider.id] = { ...next, unit: "images" };
            persist({ imageQuotas: quotas });
          },
        }).element
      );
    };
    paintQuota();

    const baseUrl = provider.requiresBaseUrl
      ? el("div", { class: "field" }, [
          el("label", { class: "label", for: `image-base-${provider.id}`, text: t("settings.keys.base") }),
          el("input", {
            class: "input",
            type: "url",
            id: provider.id === "custom" ? "image-base-custom" : `image-base-${provider.id}`,
            maxlength: 2048,
            value: settings().customImageBaseUrl || "",
            placeholder: "https://gateway.example.com/v1",
          }),
        ])
      : null;
    if (baseUrl) {
      const input = baseUrl.querySelector("input");
      input.addEventListener("change", () => persist({ customImageBaseUrl: input.value.trim() }));
    }

    const keyHint = stored
      ? el("p", { class: "field-hint", text: t("settings.keys.storedHint") })
      : provider.keyPage
        ? el("p", { class: "field-hint" }, [
            el("a", {
              href: provider.keyPage,
              target: "_blank",
              rel: "noopener noreferrer",
              text: provider.keyPage,
            }),
          ])
        : el("p", { class: "field-hint", text: provider.keyPage || "" });

    return el("article", { class: "card provider-card", "data-image-provider": provider.id }, [
      el("header", { class: "provider-head" }, [
        el("div", { class: "provider-title" }, [
          el("h2", { class: "provider-name", text: provider.name }),
          provider.freeTier
            ? el("span", { class: "provider-tier", text: t("badge.freeTier") })
            : null,
        ]),
        statusBadge(provider.id),
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: `image-key-${provider.id}`, text: t("settings.keys.apiKey") }),
        keyInput,
        keyHint,
      ]),
      el("div", { class: "field" }, [
        el("label", { class: "label", for: `image-model-${provider.id}`, text: t("settings.images.model") }),
        modelInput,
        modelList,
        el("p", { class: "field-hint", text: t("settings.images.modelHint") }),
      ]),
      baseUrl,
      quotaHost,
      el("div", { class: "card-actions" }, [save, test, remove]),
      status,
    ]);
  }

  function renderKeys() {
    if (!keysHost) return;
    clear(keysHost);
    for (const provider of IMAGE_PROVIDERS) keysHost.append(imageCard(provider));
  }

  function imageEntries() {
    const current = settings();
    return IMAGE_PROVIDERS.filter((provider) => keys[provider.id]).map((provider) => ({
      providerId: provider.id,
      name: provider.name,
      model: imageModelName(current, provider.id),
    }));
  }

  function orderedIds(entries) {
    const configured = entries.map((entry) => entry.providerId);
    const order = (settings().imageFallbackOrder || []).filter((id) => configured.includes(id));
    for (const id of configured) if (!order.includes(id)) order.push(id);
    return order;
  }

  function renderOrder() {
    if (!orderHost) return;
    clear(orderHost);
    const entries = imageEntries();
    if (orderEmpty) orderEmpty.hidden = entries.length > 0;
    const order = orderedIds(entries);
    order.forEach((id, index) => {
      const entry = entries.find((item) => item.providerId === id);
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
        persist({ imageFallbackOrder: next });
        renderOrder();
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
        persist({ imageFallbackOrder: next });
        renderOrder();
      });
      orderHost.append(
        el("li", { class: "fallback-item" }, [
          el("span", { class: "fallback-rank", text: String(index + 1) }),
          el("span", { class: "fallback-text" }, [
            el("strong", { text: entry.name }),
            el("span", { class: "fallback-model", text: entry.model }),
          ]),
          el("span", { class: "fallback-move" }, [up, down]),
        ])
      );
    });
    if (!order.length) {
      persist({ imageFallbackOrder: [] });
    }
  }

  async function renderStorage() {
    if (!storageHost) return;
    clear(storageHost);
    const current = settings();
    const library = createImageLibrary({ database });
    const records = await library.list({ includeDeleted: true });
    const active = records.filter((record) => !record.deletedAt);
    const trashed = records.filter((record) => record.deletedAt);
    const report = imageStorageReport(records, current.imageStorageLimit);
    const warning = report.overLimit
      ? el("p", { class: "form-error", role: "alert", text: t("settings.images.storageOver") })
      : null;

    const total = el("input", {
      class: "input",
      type: "number",
      id: "image-storage-limit",
      min: "10",
      max: "5120",
      step: "10",
      value: String(mb(current.imageStorageLimit)),
    });
    total.addEventListener("change", () => {
      const value = Math.max(10, Math.min(5120, Number(total.value) || 200));
      total.value = String(value);
      persist({ imageStorageLimit: value * 1024 * 1024 });
      renderStorage();
    });
    const perImage = el("input", {
      class: "input",
      type: "number",
      id: "image-per-limit",
      min: "1",
      max: String(mb(8 * 1024 * 1024)),
      step: "1",
      value: String(mb(current.imageMaxBytes)),
    });
    perImage.addEventListener("change", () => {
      const value = Math.max(1, Math.min(8, Number(perImage.value) || 8));
      perImage.value = String(value);
      persist({ imageMaxBytes: value * 1024 * 1024 });
    });

    const cutoff = el("input", {
      class: "input",
      type: "date",
      id: "image-cleanup-date",
    });
    const deleteOlder = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("settings.images.deleteOlder"),
    });
    deleteOlder.addEventListener("click", async () => {
      const time = cutoff.value ? new Date(`${cutoff.value}T00:00:00`).getTime() : 0;
      if (!time) {
        showToast(t("settings.images.pickDate"), { kind: "warn" });
        return;
      }
      const selected = active.filter((record) => Number(record.createdAt) < time);
      if (!selected.length) {
        showToast(t("settings.images.none"));
        return;
      }
      const ok = await confirmAction({
        title: t("settings.images.deleteOlderTitle"),
        message: t("settings.images.deleteOlderMessage", { count: selected.length }),
        confirmLabel: t("settings.images.deleteOlder"),
        danger: true,
      });
      if (!ok) return;
      for (const record of selected) await library.softDelete(record.id);
      showToast(t("settings.images.cleaned"));
      renderStorage();
    });

    const chatSelect = el(
      "select",
      { class: "input", id: "image-cleanup-chat" },
      [el("option", { value: "", text: t("settings.images.chooseChat") })].concat(
        chats
          .filter((chat) => active.some((record) => record.chatId === chat.id))
          .map((chat) =>
            el("option", {
              value: chat.id,
              text: `${chat.title} (${active.filter((record) => record.chatId === chat.id).length})`,
            })
          )
      )
    );
    const deleteChat = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("settings.images.deleteChat"),
    });
    deleteChat.addEventListener("click", async () => {
      const chatId = chatSelect.value;
      if (!chatId) return;
      const selected = active.filter((record) => record.chatId === chatId);
      const ok = await confirmAction({
        title: t("settings.images.deleteChatTitle"),
        message: t("settings.images.deleteChatMessage", { count: selected.length }),
        confirmLabel: t("settings.images.deleteChat"),
        danger: true,
      });
      if (!ok) return;
      for (const record of selected) await library.softDelete(record.id);
      showToast(t("settings.images.cleaned"));
      renderStorage();
    });

    const emptyTrash = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("settings.images.emptyTrash"),
      disabled: !trashed.length,
    });
    emptyTrash.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("settings.images.emptyTrashTitle"),
        message: t("settings.images.emptyTrashMessage", { count: trashed.length }),
        confirmLabel: t("settings.images.emptyTrash"),
        danger: true,
      });
      if (!ok) return;
      for (const record of trashed) await library.remove(record.id);
      showToast(t("settings.images.cleaned"));
      renderStorage();
    });

    const metadata = el("input", {
      type: "checkbox",
      id: "image-embed-metadata",
      checked: Boolean(current.embedImageMetadata),
    });
    metadata.addEventListener("change", () => persist({ embedImageMetadata: metadata.checked }));
    const snapshots = el("input", {
      type: "checkbox",
      id: "image-snapshots",
      checked: Boolean(current.snapshotsIncludeImages),
    });
    snapshots.addEventListener("change", () => persist({ snapshotsIncludeImages: snapshots.checked }));

    storageHost.append(
      el("p", {
        class: "muted",
        text: t("settings.images.storageSummary", {
          count: active.length,
          size: formatBytes(report.bytes),
          limit: formatBytes(current.imageStorageLimit),
        }),
      }),
      warning,
      el("div", { class: "field-row" }, [
        el("div", { class: "field" }, [
          el("label", { class: "label", for: "image-storage-limit", text: t("settings.images.totalLimit") }),
          total,
          el("p", { class: "field-hint", text: t("settings.images.totalHint") }),
        ]),
        el("div", { class: "field" }, [
          el("label", { class: "label", for: "image-per-limit", text: t("settings.images.perImage") }),
          perImage,
          el("p", { class: "field-hint", text: t("settings.images.perImageHint") }),
        ]),
      ]),
      el("div", { class: "field-row" }, [
        el("div", { class: "field" }, [
          el("label", { class: "label", for: "image-cleanup-date", text: t("settings.images.olderThan") }),
          cutoff,
        ]),
        el("div", { class: "field" }, [
          el("label", { class: "label", for: "image-cleanup-chat", text: t("settings.images.fromChat") }),
          chatSelect,
        ]),
      ]),
      el("div", { class: "card-actions" }, [deleteOlder, deleteChat, emptyTrash]),
      el("div", { class: "checkbox-row" }, [
        metadata,
        el("label", { for: "image-embed-metadata" }, [
          el("span", { text: t("settings.images.metadata") }),
          el("span", { class: "field-hint", text: t("settings.images.metadataHint") }),
        ]),
      ]),
      el("div", { class: "checkbox-row" }, [
        snapshots,
        el("label", { for: "image-snapshots" }, [
          el("span", { text: t("settings.images.snapshots") }),
          el("span", { class: "field-hint", text: t("settings.images.snapshotsHint") }),
        ]),
      ])
    );
  }

  function render() {
    renderKeys();
    renderOrder();
    renderStorage();
  }

  async function bindExport() {
    const library = createImageLibrary({ database });
    const withImages = qs("#export-with-images");
    if (withImages) {
      withImages.addEventListener("click", async () => {
        try {
          const records = await library.list();
          const images = await exportImageRecords(records);
          const payload = exportAll({
            chats: await Promise.resolve(chats),
            settings: getSettings(),
            images,
          });
          const stamp = new Date().toISOString().slice(0, 10);
          const blob = new Blob([payload], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const link = el("a", { href: url, download: `switchyard-export-${stamp}.json` });
          document.body.append(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 2000);
          showToast(t("settings.data.exported", { count: (await Promise.resolve(chats)).length }));
        } catch (error) {
          showToast(t("settings.data.exportFailed"), { kind: "warn" });
        }
      });
    }
    const files = qs("#export-image-files");
    if (files) {
      files.addEventListener("click", async () => {
        const records = await library.list();
        if (!records.length) {
          showToast(t("settings.images.none"));
          return;
        }
        records.forEach((record, index) => {
          window.setTimeout(() => {
            const url = URL.createObjectURL(record.blob);
            const link = el("a", { href: url, download: imageFilename(record, index + 1) });
            document.body.append(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          }, index * 150);
        });
        showToast(t("settings.images.exporting", { count: records.length }));
      });
    }
  }

  refreshKeys().then(async () => {
    render();
    await bindExport();
  });
  return { refresh: async () => { await refreshKeys(); render(); } };
}
