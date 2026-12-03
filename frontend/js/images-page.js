/** Images page: the local gallery with search, filters, downloads and deletion. */
import { initLayout } from "./ui/layout.js";
import { clear, el, formatDate, qs, setText } from "./ui/dom.js";
import { showToast } from "./ui/toast.js";
import { confirmAction } from "./ui/dialog.js";
import { icon } from "./ui/icons.js";
import { onLanguageChange, t } from "./i18n.js";
import { readStoredTheme, setTheme } from "./theme.js";
import {
  createJsonArea,
  getLocalStorage,
  loadSettings,
  openChatDatabase,
  saveSettings,
} from "./storage.js";
import { APP_CONFIG } from "./config.js";
import {
  createImageLibrary,
  imageAltText,
  imageFilename,
  imageObjectUrl,
} from "./images-store.js";
import { downloadRecord, openLightbox } from "./image-ui.js";
import { imageProviderInfo } from "./image-catalog.js";
import { createTrashStore, UNDO_WINDOW_MS } from "./trash.js";

const state = {
  area: null,
  library: null,
  records: [],
  selected: new Set(),
  search: "",
  model: "",
  sort: "new",
  trash: null,
};

function filtered() {
  const term = state.search.trim().toLowerCase();
  const list = state.records.filter((record) => {
    if (record.deletedAt) return false;
    if (state.model && `${record.provider}/${record.model}` !== state.model) return false;
    if (!term) return true;
    return `${record.prompt} ${record.revisedPrompt || ""} ${record.model} ${record.provider}`
      .toLowerCase()
      .includes(term);
  });
  return list.sort((left, right) =>
    state.sort === "old" ? left.createdAt - right.createdAt : right.createdAt - left.createdAt
  );
}

function updateSelectionButtons() {
  const download = qs("#images-download");
  const remove = qs("#images-delete");
  if (download) download.disabled = state.selected.size === 0;
  if (remove) remove.disabled = state.selected.size === 0;
}

function tile(record) {
  const check = el("input", {
    type: "checkbox",
    class: "image-select-box",
    "aria-label": t("images.selectOne", { prompt: record.prompt.slice(0, 60) }),
    checked: state.selected.has(record.id),
  });
  check.addEventListener("change", () => {
    if (check.checked) state.selected.add(record.id);
    else state.selected.delete(record.id);
    updateSelectionButtons();
  });
  const image = el("img", {
    class: "image-card-img",
    src: imageObjectUrl(record),
    alt: imageAltText(record, t),
    width: record.width || undefined,
    height: record.height || undefined,
    loading: "lazy",
    decoding: "async",
  });
  const open = el(
    "button",
    { class: "image-open", type: "button", "aria-label": t("image.action.open") },
    [image]
  );
  open.addEventListener("click", () => {
    const list = filtered();
    const index = list.findIndex((item) => item.id === record.id);
    openLightbox(list, Math.max(0, index), {
      onDownload: (item, number) => downloadRecord(item, number),
      onUsePrompt: (item) => {
        window.location.assign(`/app/chat?new=1&prompt=${encodeURIComponent(item.prompt)}`);
      },
    });
  });
  const provider = imageProviderInfo(record.provider);
  return el("article", { class: "image-tile", "data-image-id": record.id }, [
    el("div", { class: "image-tile-head" }, [
      el("label", { class: "image-select" }, [check, el("span", { class: "sr-only", text: t("images.select") })]),
      el("button", {
        class: "icon-btn icon-btn-sm",
        type: "button",
        "aria-label": t("image.action.download"),
        title: t("image.action.download"),
        on: { click: () => downloadRecord(record, 1) },
      }, [icon("download", { size: 15 })]),
    ]),
    open,
    el("div", { class: "image-tile-body" }, [
      el("p", { class: "image-prompt", text: record.prompt }),
      el("p", {
        class: "image-meta",
        text: `${provider ? provider.name : record.provider} / ${record.model}`,
      }),
      el("p", {
        class: "image-meta",
        text: `${formatDate(record.createdAt)}${
          record.width && record.height ? ` / ${record.width} x ${record.height}` : ""
        }`,
      }),
    ]),
  ]);
}

function render() {
  const gallery = qs("#image-gallery");
  if (!gallery) return;
  clear(gallery);
  const list = filtered();
  const count = qs("#images-count");
  const empty = qs("#images-empty");
  if (count) setText(count, t("images.count", { count: list.length }));
  if (empty) empty.hidden = list.length > 0;
  for (const record of list) gallery.append(tile(record));
  updateSelectionButtons();
}

function renderFilters() {
  const select = qs("#images-model");
  if (!select) return;
  const previous = state.model;
  clear(select);
  select.append(el("option", { value: "", text: t("images.allModels") }));
  const models = Array.from(
    new Set(state.records.filter((record) => !record.deletedAt).map((record) => `${record.provider}/${record.model}`))
  ).sort();
  for (const value of models) {
    const [providerId, ...model] = value.split("/");
    const info = imageProviderInfo(providerId);
    select.append(
      el("option", {
        value,
        text: `${info ? info.name : providerId} / ${model.join("/")}`,
      })
    );
  }
  select.value = models.includes(previous) ? previous : "";
  state.model = select.value;
  if (qs("#images-sort")) qs("#images-sort").value = state.sort;
}

async function reload() {
  state.records = await state.library.list({ includeDeleted: true });
  state.selected.clear();
  renderFilters();
  render();
}

async function deleteSelected() {
  const ids = Array.from(state.selected);
  if (!ids.length) return;
  const ok = await confirmAction({
    title: t("images.deleteTitle"),
    message: t("images.deleteMessage", { count: ids.length }),
    confirmLabel: t("images.deleteSelected"),
    danger: true,
  });
  if (!ok) return;
  const records = state.records.filter((record) => ids.includes(record.id));
  for (const record of records) await state.library.softDelete(record.id);
  const entry = state.trash.add({
    kind: "images",
    id: `images-${Date.now()}`,
    title: t("images.trashTitle", { count: records.length }),
    payload: { ids },
  });
  await reload();
  showToast(t("images.deleted", { count: records.length }), {
    kind: "info",
    timeout: UNDO_WINDOW_MS,
    action: {
      label: t("common.undo"),
      onSelect: async () => {
        for (const id of ids) await state.library.restore(id);
        state.trash.drop(entry.trashId);
        await reload();
        showToast(t("images.restored"));
      },
    },
  });
}

async function downloadSelected() {
  const list = filtered().filter((record) => state.selected.has(record.id));
  list.forEach((record, index) => {
    window.setTimeout(() => downloadRecord(record, index + 1), index * 150);
  });
  if (list.length) showToast(t("images.downloading", { count: list.length }));
}

async function init() {
  state.area = createJsonArea(getLocalStorage());
  initLayout({ area: state.area });
  const settings = loadSettings(state.area);
  const storedTheme = readStoredTheme(state.area);
  settings.theme = ["light", "dark", "contrast", "system"].includes(storedTheme)
    ? storedTheme
    : settings.theme;
  saveSettings(state.area, settings);
  setTheme(settings.theme, { persist: true });
  const database = await openChatDatabase();
  state.library = createImageLibrary({ database });
  state.trash = createTrashStore(state.area);
  await state.library.purgeExpired();
  await reload();

  const search = qs("#images-search");
  if (search) {
    search.addEventListener("input", () => {
      state.search = search.value;
      render();
    });
  }
  const model = qs("#images-model");
  if (model) {
    model.addEventListener("change", () => {
      state.model = model.value;
      render();
    });
  }
  const sort = qs("#images-sort");
  if (sort) {
    sort.addEventListener("change", () => {
      state.sort = sort.value;
      render();
    });
  }
  const selectAll = qs("#images-select-all");
  if (selectAll) {
    selectAll.addEventListener("click", () => {
      const list = filtered();
      const all = list.every((record) => state.selected.has(record.id));
      state.selected.clear();
      if (!all) for (const record of list) state.selected.add(record.id);
      render();
    });
  }
  const download = qs("#images-download");
  if (download) download.addEventListener("click", downloadSelected);
  const remove = qs("#images-delete");
  if (remove) remove.addEventListener("click", deleteSelected);

  onLanguageChange(() => {
    renderFilters();
    render();
  });

  document.title = t("app.title.images");
  void APP_CONFIG;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
