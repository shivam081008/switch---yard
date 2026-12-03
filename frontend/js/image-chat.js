/**
 * Image mode: generation, failover, storage and the message actions.
 *
 * A generation is one request with up to four images. Images are stored as
 * Blobs in IndexedDB and the message only keeps their ids. Content policy
 * refusals are shown plainly and never switch models on their own.
 */
import { clear, copyToClipboard, el, qs } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { confirmAction } from "./ui/dialog.js";
import { t } from "./i18n.js";
import { createId, loadCooldowns, loadRejected, saveCooldowns, saveRejected } from "./storage.js";
import { getCustomApis } from "./providers.js";
import {
  imageModelEntries,
  imageModelName,
  imageModelLabel,
  imageProviderInfo,
  rankedImageEntries,
} from "./image-catalog.js";
import {
  defaultImageOptions,
  normalizeImageOptions,
  optionsForModel,
  randomSeed,
  rememberOptions,
  resolveAspectRatio,
  resolveRequestSize,
  supports,
} from "./image-options.js";
import {
  buildImageRecord,
  createImageLibrary,
  imageAltText,
  imageStorageReport,
} from "./images-store.js";
import * as imagesApi from "./images-api.js";
import {
  buildImageCard,
  buildImageError,
  buildJobCard,
  buildModeSwitch,
  buildOptionsPanel,
  copyRecord,
  downloadRecord,
  openLightbox,
} from "./image-ui.js";
import { addQuotaUsage, evaluateModel, planThresholdSwitch, quotaUsage } from "./usage.js";
import {
  classifyFailure,
  planRecovery,
  providerLabel,
  shouldCoolDown,
  startCooldown,
} from "./failover.js";
import { buildDetails } from "./details.js";

const MODE_KEY = "switchyard.composerMode";
const ACTIVE_IMAGE_KEY = "switchyard.activeImageModel";

export function createImageChat({
  area,
  vault,
  database,
  getSettings,
  saveSettings,
  getChat,
  ensureChat,
  persistChat,
  renderMessages,
  withLock,
  onModeChange,
} = {}) {
  const library = createImageLibrary({ database });
  const headerUsageByProvider = {};
  let mode = area.get(MODE_KEY, "text") === "image" ? "image" : "text";
  let keys = {};
  let entries = [];
  let activeId = area.get(ACTIVE_IMAGE_KEY, null);
  let job = null;
  let lastFailure = null;
  let switchRoot = null;
  let optionsPanel = null;

  const settings = () => getSettings();

  function statusFor(providerId) {
    if (!keys[providerId]) return "not-configured";
    if (loadRejected(area).includes(providerId)) return "rejected";
    if ((loadCooldowns(area)[providerId] || 0) > Date.now()) return "cooling";
    return "ready";
  }

  function buildEntries() {
    const current = settings();
    return imageModelEntries({
      settings: current,
      keys,
      customApis: getCustomApis(),
      statusFor,
    });
  }

  async function refreshKeys() {
    try {
      keys = await vault.getKeys();
    } catch (error) {
      keys = {};
    }
    entries = buildEntries();
  }

  function orderedEntries() {
    return rankedImageEntries(settings(), entries);
  }

  function activeEntry() {
    const list = orderedEntries();
    const wanted = list.find((entry) => entry.providerId === activeId);
    if (wanted) return wanted;
    return list.find((entry) => entry.status !== "rejected") || list[0] || null;
  }

  function setActive(providerId, { manual = true } = {}) {
    activeId = providerId;
    area.set(ACTIVE_IMAGE_KEY, providerId);
    const chat = getChat();
    if (manual && chat) {
      chat.manualOverride = true;
      chat.updatedAt = Date.now();
      persistChat();
      showToast(t("usage.manualOn"));
    }
    renderOptions();
    if (onModeChange) onModeChange(mode);
  }

  function isImage() {
    return mode === "image";
  }

  function currentOptions(entry = activeEntry()) {
    if (!entry) return defaultImageOptions();
    return optionsForModel(settings().imageOptions, entry.providerId, entry.model);
  }

  function renderOptions() {
    const host = qs("#image-options");
    const entry = activeEntry();
    if (!host || !entry) {
      if (host) clear(host);
      optionsPanel = null;
      return;
    }
    clear(host);
    optionsPanel = buildOptionsPanel({
      entry,
      options: currentOptions(entry),
      onChange: (next) => {
        const current = settings();
        const imageOptions = rememberOptions(
          current.imageOptions,
          entry.providerId,
          entry.model,
          next
        );
        saveSettings({ ...current, imageOptions });
      },
      onReset: () => defaultImageOptions(),
    });
    host.append(optionsPanel);
  }

  function paintMode() {
    if (switchRoot) switchRoot.paint(mode);
    document.body.classList.toggle("image-mode", mode === "image");
    const input = qs("#composer-input");
    const send = qs("#send-button");
    const optionsHost = qs("#image-options");
    if (input) {
      input.placeholder = t(isImage() ? "image.placeholder" : "chat.composer.placeholder");
    }
    if (send) {
      const label = t(isImage() ? "image.generate" : "chat.send");
      send.setAttribute("aria-label", label);
      send.title = t(isImage() ? "image.generateTitle" : "chat.send.title");
    }
    if (optionsHost) optionsHost.hidden = !isImage();
    renderOptions();
    if (onModeChange) onModeChange(mode);
  }

  function setMode(next) {
    mode = next === "image" ? "image" : "text";
    area.set(MODE_KEY, mode);
    paintMode();
    const input = qs("#composer-input");
    if (input) input.focus();
  }

  const REASON_KEYS = {
    "rate limit": "details.reason.rateLimit",
    quota: "details.reason.quota",
    outage: "details.reason.outage",
    "request refused": "details.reason.manual",
  };

  function reasonLabel(reason) {
    return t(REASON_KEYS[reason] || "details.reason.outage");
  }

  function imageUsages(activeProviderId) {
    const usages = {};
    for (const item of entries) {
      usages[item.providerId] = evaluateModel({
        providerId: item.providerId,
        header: headerUsageByProvider[item.providerId] || null,
        quota: settings().imageQuotas[item.providerId] || null,
        context: null,
      });
    }
    return usages;
  }

  async function maybeThresholdEntry(entry, chat) {
    if (!entry || !chat || chat.manualOverride) return entry;
    const plan = planThresholdSwitch({
      activeId: entry.providerId,
      order: settings().imageFallbackOrder,
      entries: orderedEntries(),
      usages: imageUsages(entry.providerId),
      threshold: settings().autoSwitchThresholdPercent,
      cooldowns: loadCooldowns(area),
    });
    if (plan.action === "switch" && plan.targetId) {
      const target = entries.find((item) => item.providerId === plan.targetId);
      insertNote(
        chat,
        t("image.switched", {
          from: providerLabel(entry),
          to: providerLabel(target),
          reason: t("details.reason.threshold"),
        })
      );
      chat.updatedAt = Date.now();
      await persistChat();
      setActive(plan.targetId, { manual: false });
      return target || entry;
    }
    if (plan.action === "all-above") {
      showToast(
        t("autoSwitch.allAbove", { percent: settings().autoSwitchThresholdPercent }),
        { kind: "warn", timeout: 9000 }
      );
    }
    return entry;
  }

  async function settleAssistant(chat, assistant) {
    if (!chat || !assistant) return;
    if (!assistant.images || !assistant.images.length) {
      chat.messages = chat.messages.filter((message) => message.id !== assistant.id);
    } else {
      assistant.partial = false;
    }
    chat.updatedAt = Date.now();
    await persistChat();
    renderMessages();
  }

  function insertNote(chat, text) {
    chat.messages.push({
      id: createId(),
      role: "system-note",
      content: text,
      provider: null,
      model: null,
      createdAt: Date.now(),
      partial: false,
    });
    chat.updatedAt = Date.now();
  }

  function clearJob() {
    if (job && job.card) job.card.stop();
    job = null;
    const host = qs("#image-job");
    if (host) {
      clear(host);
      host.hidden = true;
    }
  }

  function showJob(count, onCancel) {
    const host = qs("#image-job");
    if (!host) return null;
    clear(host);
    host.hidden = false;
    const card = buildJobCard({ count, onCancel });
    host.append(card.element);
    return card;
  }

  function showError(message, { retry = null, another = null } = {}) {
    const host = qs("#image-job");
    if (!host) return;
    clear(host);
    host.hidden = false;
    host.append(
      buildImageError({
        message,
        onRetry: retry,
        onAnother: another,
        onDismiss: () => clearJob(),
      })
    );
  }

  function imageCountReport(entry) {
    if (!entry) return null;
    const report = evaluateModel({
      providerId: entry.providerId,
      header: headerUsageByProvider[entry.providerId] || null,
      quota: settings().imageQuotas[entry.providerId] || null,
      context: null,
    });
    return { ...report, unit: "images" };
  }

  function recordResultUsage(entry, usage) {
    if (!entry || !usage) return;
    headerUsageByProvider[entry.providerId] = usage;
  }

  function countGenerated(entry, count) {
    if (!entry) return;
    const current = settings();
    const quota = current.imageQuotas[entry.providerId];
    if (!quota || !quota.tokenLimit) return;
    saveSettings({
      ...current,
      imageQuotas: {
        ...current.imageQuotas,
        [entry.providerId]: addQuotaUsage(quota, count, Date.now()),
      },
    });
    if (onModeChange) onModeChange(mode);
  }

  async function buildRecords(entry, prompt, chat, assistant, result) {
    const current = settings();
    const records = [];
    let index = 0;
    for (const image of result.images) {
      const record = buildImageRecord(image, {
        chatId: chat.id,
        messageId: assistant.id,
        prompt,
        provider: entry.providerId,
        model: entry.model,
        createdAt: Date.now() + index,
        embedPrompt: current.embedImageMetadata,
      });
      if (current.imageMaxBytes && record.size > current.imageMaxBytes) {
        showToast(
          t("image.tooLarge", {
            size: Math.round(current.imageMaxBytes / (1024 * 1024)),
          }),
          { kind: "warn" }
        );
        continue;
      }
      records.push(record);
      index += 1;
    }
    if (records.length) {
      await library.addMany(records);
      const all = await library.list({ includeDeleted: true });
      const report = imageStorageReport(all, current.imageStorageLimit);
      if (report.overLimit) {
        showToast(t("settings.images.storageOver"), { kind: "warn", timeout: 9000 });
      }
    }
    return records;
  }

  function requestOptions(entry, options) {
    const spec = imageProviderInfo(entry.providerId) || { supports: [] };
    const seed = options.seed ? Number(options.seed) : options.lockSeed ? Number(randomSeed()) : null;
    return {
      size: resolveRequestSize(options, spec),
      aspectRatio: resolveAspectRatio(options, spec),
      negativePrompt: supports(spec, "negative_prompt") ? options.negativePrompt : "",
      count: options.count,
      seed,
      options: {
        quality: supports(spec, "quality") ? options.quality || null : null,
        style: supports(spec, "style") ? options.style || null : null,
      },
    };
  }

  async function runGeneration({
    entry,
    prompt,
    chat,
    assistant,
    options,
    failures = [],
    previousIds = [],
    thresholdSwitched = false,
  }) {
    const controller = new AbortController();
    const request = requestOptions(entry, options);
    const startedAt = Date.now();
    const key = await vault.getKey(entry.providerId).catch(() => "");
    if (!key) {
      showError(t("image.noKey", { provider: entry.name }), {
        another: tryAnother,
      });
      return { ok: false, cancelled: false };
    }
    job = { controller, startedAt };
    job.card = showJob(options.count, () => controller.abort());
    try {
      const result = await imagesApi.generateImage({
        provider: entry.providerId,
        model: entry.model,
        prompt,
        negativePrompt: request.negativePrompt,
        size: request.size,
        aspectRatio: request.aspectRatio,
        count: request.count,
        seed: request.seed,
        options: request.options,
        baseUrl: entry.baseUrl,
        key,
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        clearJob();
        await settleAssistant(chat, assistant);
        return { ok: false, cancelled: true };
      }
      clearJob();
      const records = await buildRecords(entry, prompt, chat, assistant, result);
      if (!records.length) {
        await settleAssistant(chat, assistant);
        showError(t("image.error.empty"), { retry: () => retryLast(), another: tryAnother });
        return { ok: false, cancelled: false };
      }
      assistant.content = "";
      assistant.images = records.map((record) => record.id);
      assistant.imagePrompt = prompt;
      assistant.imageOptions = normalizeImageOptions(options);
      assistant.partial = false;
      assistant.provider = entry.providerId;
      assistant.model = entry.model;
      assistant.details = buildDetails({
        provider: entry.providerId,
        model: entry.model,
        startedAt,
        firstTokenAt: Date.now(),
        promptText: prompt,
        replyText: "",
        autoSwitch: failures.length > 0,
      });
      if (assistant.details) {
        if (failures.length) assistant.details.switchReason = "outage";
        else if (thresholdSwitched) assistant.details.switchReason = "threshold";
        assistant.details.imageCount = records.length;
      }
      for (const id of previousIds) await library.softDelete(id);
      chat.updatedAt = Date.now();
      await persistChat();
      countGenerated(entry, records.length);
      recordResultUsage(entry, result.usage);
      renderMessages();
      return { ok: true, cancelled: false };
    } catch (error) {
      clearJob();
      if (controller.signal.aborted) {
        await settleAssistant(chat, assistant);
        return { ok: false, cancelled: true };
      }
      const classified = classifyFailure({
        kind: error.kind,
        status: error.status,
        message: error.message,
      });
      if (previousIds.length) {
        assistant.images = previousIds.slice();
        assistant.partial = false;
        chat.updatedAt = Date.now();
        await persistChat();
        renderMessages();
      }
      if (classified.kind === "request_error") {
        await settleAssistant(chat, assistant);
        showError(error.message || t("image.error.generic"), {
          retry: () => retryLast(),
          another: tryAnother,
        });
        lastFailure = { prompt, chat, assistant, options };
        return { ok: false, cancelled: false, policy: error.kind === "content_policy" };
      }
      failures.push({ providerId: entry.providerId, provider: entry.name, reason: classified.reason });
      if (classified.kind === "key_rejected") {
        saveRejected(area, [...loadRejected(area), entry.providerId]);
      }
      if (shouldCoolDown(classified.kind, classified.reason)) {
        saveCooldowns(
          area,
          startCooldown(loadCooldowns(area), entry.providerId, settings().cooldownMinutes)
        );
      }
      await refreshKeys();
      const plan = planRecovery({
        failure: { kind: error.kind, status: error.status, message: error.message },
        activeId: entry.providerId,
        order: settings().imageFallbackOrder,
        entries,
        cooldowns: loadCooldowns(area),
        autoSwitch: settings().autoSwitch,
      });
      if (plan.action === "switch" && plan.nextId) {
        const nextEntry = entries.find((item) => item.providerId === plan.nextId);
        insertNote(
          chat,
          t("image.switched", {
            from: providerLabel(entry),
            to: providerLabel(nextEntry),
            reason: reasonLabel(plan.reason),
          })
        );
        await persistChat();
        activeId = plan.nextId;
        area.set(ACTIVE_IMAGE_KEY, plan.nextId);
        return runGeneration({
          entry: nextEntry || entry,
          prompt,
          chat,
          assistant,
          options,
          failures,
        });
      }
      if (plan.action === "prompt" && plan.nextId) {
        const accepted = await confirmAction({
          title: t("chat.error.switch.title"),
          message: t("chat.error.switch.message", {
            reason: plan.reason,
            model: providerLabel(plan.nextEntry),
          }),
          confirmLabel: t("chat.error.switch.confirm", { model: providerLabel(plan.nextEntry) }),
          cancelLabel: t("chat.error.switch.stay"),
        });
        if (accepted) {
          const nextEntry = entries.find((item) => item.providerId === plan.nextId);
          insertNote(
            chat,
            t("image.switched", {
              from: providerLabel(entry),
              to: providerLabel(nextEntry),
              reason: reasonLabel(plan.reason),
            })
          );
          await persistChat();
          activeId = plan.nextId;
          area.set(ACTIVE_IMAGE_KEY, plan.nextId);
          return runGeneration({
            entry: nextEntry || entry,
            prompt,
            chat,
            assistant,
            options,
            failures,
          });
        }
      }
      showError(error.message || t("image.error.generic"), {
        retry: () => retryLast(),
        another: tryAnother,
      });
      lastFailure = { prompt, chat, assistant, options };
      return { ok: false, cancelled: false };
    }
  }

  async function submit(text) {
    if (!isImage()) return false;
    if (job) return true;
    let entry = activeEntry();
    if (!entry) {
      showToast(t("image.addKeyFirst"), { kind: "warn" });
      return true;
    }
    const chat = await ensureChat(text);
    const beforeSwitch = entry.providerId;
    entry = await maybeThresholdEntry(entry, chat);
    const thresholdSwitched = entry.providerId !== beforeSwitch;
    const userMessage = {
      id: createId(),
      role: "user",
      content: text,
      provider: null,
      model: null,
      createdAt: Date.now(),
      partial: false,
    };
    const assistant = {
      id: createId(),
      role: "assistant",
      content: "",
      provider: entry.providerId,
      model: entry.model,
      createdAt: Date.now(),
      partial: true,
      images: [],
      imagePrompt: text,
    };
    chat.messages.push(userMessage, assistant);
    chat.updatedAt = Date.now();
    await persistChat();
    renderMessages();
    const options = currentOptions(entry);
    lastFailure = { prompt: text, chat, assistant, options, thresholdSwitched };
    await runGeneration({ entry, prompt: text, chat, assistant, options, thresholdSwitched });
    return true;
  }

  async function retryLast(chosen = null) {
    if (!lastFailure || job) return;
    const { prompt, chat, assistant, options } = lastFailure;
    let { thresholdSwitched = false } = lastFailure;
    const entry = chosen || activeEntry();
    if (!entry) return;
    lastFailure = null;
    if (chosen) {
      setActive(chosen.providerId, { manual: false });
      if (chosen.providerId !== assistant.provider) thresholdSwitched = false;
    }
    if (!chat.messages.some((message) => message.id === assistant.id)) {
      chat.messages.push(assistant);
      chat.updatedAt = Date.now();
      await persistChat();
    }
    await runGeneration({ entry, prompt, chat, assistant, options, thresholdSwitched });
  }

  function tryAnother() {
    openImagePicker({ onSelect: (entry) => retryLast(entry) });
  }

  async function regenerate(message, { vary = false, entry = null } = {}) {
    const chat = getChat();
    if (!chat || job) return;
    const target = entry || activeEntry();
    if (!target) {
      showToast(t("image.addKeyFirst"), { kind: "warn" });
      return;
    }
    const prompt = String(message.imagePrompt || message.content || "").trim();
    if (!prompt) return;
    const baseOptions = normalizeImageOptions(message.imageOptions || currentOptions(target));
    const options = vary
      ? { ...baseOptions, seed: randomSeed(), lockSeed: true }
      : { ...baseOptions, seed: baseOptions.seed || "" };
    const previousIds = Array.isArray(message.images) ? message.images.slice() : [];
    message.images = [];
    message.partial = true;
    message.provider = target.providerId;
    message.model = target.model;
    chat.updatedAt = Date.now();
    await persistChat();
    renderMessages();
    lastFailure = { prompt, chat, assistant: message, options };
    await runGeneration({
      entry: target,
      prompt,
      chat,
      assistant: message,
      options,
      previousIds,
    });
  }

  function usePrompt(text) {
    const input = qs("#composer-input");
    if (!input) return;
    setMode("image");
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  }

  function openImagePicker({ onSelect = null } = {}) {
    const list = orderedEntries().filter((entry) => entry.status !== "rejected");
    const dialog = el("dialog", {
      class: "dialog dialog-wide",
      id: "image-model-dialog",
      "aria-labelledby": "image-model-title",
    });
    const close = () => {
      if (typeof dialog.close === "function") dialog.close();
      dialog.remove();
    };
    const options = el("ul", { class: "model-list" });
    for (const entry of list) {
      const button = el(
        "button",
        {
          class: `model-option${activeEntry() && activeEntry().providerId === entry.providerId ? " is-active" : ""}`,
          type: "button",
        },
        [
          el("span", { class: "model-option-name" }, [
            el("strong", { text: entry.name }),
            el("span", { class: "model-option-model", text: entry.model }),
          ]),
          entry.freeTier
            ? el("span", { class: "provider-tier", text: t("badge.freeTier") })
            : null,
        ]
      );
      button.addEventListener("click", () => {
        close();
        if (onSelect) onSelect(entry);
        else setActive(entry.providerId);
      });
      options.append(el("li", {}, [button]));
    }
    dialog.append(
      el("h2", { class: "dialog-title", id: "image-model-title", text: t("image.modelTitle") }),
      el("p", { class: "dialog-hint", text: t("image.modelHint") }),
      list.length ? options : el("p", { class: "dialog-hint", text: t("image.noModels") }),
      el("div", { class: "dialog-actions" }, [
        el("a", { class: "btn", href: "/settings#images", text: t("chat.modelDialog.manage") }),
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("common.close"),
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
    const first = dialog.querySelector(".model-option");
    if (first) first.focus();
  }

  async function openRecord(records, index) {
    openLightbox(records, index, {
      onUsePrompt: (record) => usePrompt(record.prompt),
      onDownload: (record, number) => downloadRecord(record, number),
    });
  }

  async function renderMessageImages(container, message) {
    const ids = Array.isArray(message.images) ? message.images : [];
    if (!ids.length) return;
    const records = [];
    for (const id of ids) {
      const record = await library.get(id);
      if (record && !record.deletedAt) records.push(record);
    }
    if (!records.length) {
      container.append(el("p", { class: "muted small", text: t("image.missing") }));
      return;
    }
    const grid = el("div", { class: "image-grid" });
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const card = await buildImageCard(record, {
        onOpen: () => openRecord(records, index),
        onDownload: (item) => downloadRecord(item, index + 1),
        onCopy: async (item) => {
          const copied = await copyRecord(item);
          showToast(copied ? t("image.copied") : t("image.copyBlocked"), {
            kind: copied ? "info" : "warn",
          });
        },
        onRegenerate: (item) =>
          regenerate(message, { entry: entries.find((entry) => entry.providerId === item.providerId) }),
        onVary: (item) =>
          regenerate(message, {
            vary: true,
            entry: entries.find((entry) => entry.providerId === item.providerId),
          }),
        onAnother: () =>
          openImagePicker({ onSelect: (entry) => regenerate(message, { entry }) }),
        onUsePrompt: (item) => usePrompt(item.prompt),
      });
      grid.append(card);
    }
    container.append(grid);
  }

  function mount() {
    const modeHost = qs("#mode-switch");
    if (modeHost) {
      switchRoot = buildModeSwitch({ mode, onChange: setMode });
      clear(modeHost);
      modeHost.append(switchRoot.element);
    }
    const optionsHost = qs("#image-options");
    if (optionsHost) optionsHost.hidden = !isImage();
    paintMode();
    refreshKeys().then(() => {
      renderOptions();
      if (onModeChange) onModeChange(mode);
    });
    window.addEventListener("switchyard:settings", () => {
      refreshKeys().then(() => {
        renderOptions();
        if (onModeChange) onModeChange(mode);
      });
    });
    window.addEventListener("switchyard:threshold", () => {
      if (onModeChange) onModeChange(mode);
    });
    return { isImage, setMode, submit };
  }

  async function refresh() {
    await refreshKeys();
    renderOptions();
    if (onModeChange) onModeChange(mode);
  }

  function reset() {
    if (job && job.controller) job.controller.abort();
    clearJob();
    lastFailure = null;
  }

  async function collectAllImages() {
    return library.list();
  }

  async function collectChatImages(chatId) {
    const all = await library.list({ includeDeleted: true });
    return all.filter((record) => record.chatId === chatId && !record.deletedAt);
  }

  async function deleteChatImages(chatId) {
    const records = await collectChatImages(chatId);
    for (const record of records) await library.softDelete(record.id);
    return records.map((record) => record.id);
  }

  async function restoreChatImages(chatId) {
    const all = await library.list({ includeDeleted: true });
    for (const record of all) {
      if (record.chatId === chatId && record.deletedAt) await library.restore(record.id);
    }
  }

  function historyForModel(messages) {
    return (Array.isArray(messages) ? messages : []).map((message) => {
      if (!message.images || !message.images.length) return message;
      return {
        ...message,
        content:
          message.role === "user"
            ? String(message.imagePrompt || message.content || "")
            : t("image.historyNote"),
      };
    });
  }

  return {
    mount,
    refresh,
    reset,
    isBusy: () => Boolean(job),
    collectAllImages,
    collectChatImages,
    deleteChatImages,
    restoreChatImages,
    isImage,
    setMode,
    submit,
    retryLast,
    renderMessageImages,
    historyForModel,
    usePrompt,
    openPicker: openImagePicker,
    activeEntry,
    entries: () => orderedEntries(),
    setActive,
    currentOptions,
    usageReport: () => imageCountReport(activeEntry()),
    headerUsage: (providerId) => headerUsageByProvider[providerId] || null,
    recordHeaderUsage(providerId, window) {
      if (providerId && window) headerUsageByProvider[providerId] = window;
    },
    altText: (record) => imageAltText(record, t),
    modelLabel: (entry) => imageModelLabel(entry.providerId, entry.model),
    countFor: (providerId) => {
      const quota = settings().imageQuotas[providerId];
      const usage = quotaUsage(quota);
      return usage ? { used: usage.used, limit: usage.limit, percent: usage.percent } : null;
    },
    defaultModel: (providerId) => imageModelName(settings(), providerId),
    labels: {
      count: (entry) => imageModelLabel(entry.providerId, entry.model),
    },
    copy: copyToClipboard,
  };
}
