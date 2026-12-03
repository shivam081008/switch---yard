/**
 * Image mode interface pieces: the Text/Image switch, the options panel, the
 * generating card, the error card, image cards and the full size dialog.
 *
 * Images are only ever shown through an <img> element with a Blob URL. Nothing
 * here builds markup from image bytes, and no provider URL reaches the page.
 */
import { clear, el } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { t } from "./i18n.js";
import {
  ASPECT_PRESETS,
  MAX_IMAGES,
  normalizeImageOptions,
  randomSeed,
  supports,
} from "./image-options.js";
import {
  imageAltText,
  imageFilename,
  releaseImageUrl,
  imageObjectUrl,
} from "./images-store.js";
import { imageProviderInfo } from "./image-catalog.js";

export function buildModeSwitch({ mode = "text", onChange } = {}) {
  const root = el("div", {
    class: "mode-switch",
    id: "mode-switch",
    role: "group",
    "aria-label": t("image.mode.label"),
  });
  const buttons = {};
  for (const kind of ["text", "image"]) {
    const button = el(
      "button",
      {
        class: "mode-switch-button",
        type: "button",
        "data-mode": kind,
        "aria-pressed": String(mode === kind),
        "aria-label": t(kind === "text" ? "image.mode.text" : "image.mode.image"),
        title: t(kind === "text" ? "image.mode.text" : "image.mode.image"),
      },
      [
        icon(kind === "text" ? "textMode" : "image", { size: 14 }),
        el("span", { text: t(kind === "text" ? "image.mode.text" : "image.mode.image") }),
      ]
    );
    button.addEventListener("click", () => onChange(kind));
    buttons[kind] = button;
    root.append(button);
  }
  return {
    element: root,
    paint(next) {
      for (const [kind, button] of Object.entries(buttons)) {
        button.setAttribute("aria-pressed", String(kind === next));
      }
    },
  };
}

function aspectControls({ getOptions, spec, update }) {
  if (!supports(spec, "aspect_ratio") && !supports(spec, "size")) return null;
  const group = el("div", { class: "aspect-group", role: "group", "aria-label": t("image.options.aspect") });
  for (const preset of ASPECT_PRESETS) {
    const active = getOptions().aspectRatio === preset.id;
    const button = el(
      "button",
      {
        class: `aspect-button${active ? " is-active" : ""}`,
        type: "button",
        "aria-pressed": String(active),
        title: t(preset.labelKey),
      },
      [el("span", { class: "aspect-shape", "data-aspect": preset.id, "aria-hidden": "true" })]
    );
    button.addEventListener("click", () => {
      // Read the live options: building from the snapshot taken when the
      // panel was created would silently reset count, seed and the rest.
      const next = normalizeImageOptions({
        ...getOptions(),
        aspectRatio: preset.id,
        size: preset.size,
      });
      update(next);
      for (const sibling of group.querySelectorAll(".aspect-button")) {
        sibling.classList.remove("is-active");
        sibling.setAttribute("aria-pressed", "false");
      }
      button.classList.add("is-active");
      button.setAttribute("aria-pressed", "true");
      const sizeInput = group.closest("#image-options-panel")?.querySelector(".image-size-input");
      if (sizeInput) sizeInput.value = next.size;
    });
    group.append(button);
  }
  return group;
}

export function buildOptionsPanel({ entry, options, onChange, onReset } = {}) {
  const panel = el("details", { class: "image-options-panel", id: "image-options-panel" });
  const spec = entry || { supports: [] };
  const current = normalizeImageOptions(options);
  let value = current;

  const summary = el("summary", { class: "image-options-summary" }, [
    icon("sliders", { size: 14 }),
    el("span", { text: t("image.options.title") }),
  ]);
  const body = el("div", { class: "image-options-body" });
  const update = (next) => {
    value = normalizeImageOptions(next);
    onChange(value);
  };

  const aspects = aspectControls({ getOptions: () => value, spec, update });
  if (aspects) body.append(el("div", { class: "field" }, [
    el("span", { class: "label", text: t("image.options.aspect") }),
    aspects,
  ]));

  if (supports(spec, "size")) {
    const sizeInput = el("input", {
      class: "input image-size-input",
      type: "text",
      id: "image-size",
      value: value.size,
      placeholder: "1024x1024",
      pattern: "\\d{2,4}x\\d{2,4}",
      maxlength: 9,
      "aria-label": t("image.options.size"),
    });
    const applySize = () => {
      if (!/^\d{2,4}x\d{2,4}$/.test(sizeInput.value.trim())) {
        sizeInput.value = value.size;
        return;
      }
      update({ ...value, size: sizeInput.value.trim() });
    };
    sizeInput.addEventListener("change", applySize);
    body.append(el("div", { class: "field" }, [
      el("label", { class: "label", for: "image-size", text: t("image.options.size") }),
      sizeInput,
      el("p", { class: "field-hint", text: t("image.options.sizeHint") }),
    ]));
  }

  const countInput = el("input", {
    class: "input",
    type: "number",
    id: "image-count",
    min: "1",
    max: String(MAX_IMAGES),
    step: "1",
    value: String(value.count),
  });
  countInput.addEventListener("change", () => {
    const count = Math.max(1, Math.min(MAX_IMAGES, Math.round(Number(countInput.value) || 1)));
    countInput.value = String(count);
    update({ ...value, count });
  });

  const negative = supports(spec, "negative_prompt")
    ? el("textarea", {
        class: "input textarea",
        id: "image-negative",
        rows: 2,
        maxlength: 2000,
        value: value.negativePrompt,
        "aria-label": t("image.options.negative"),
      })
    : null;
  if (negative) {
    negative.addEventListener("change", () => update({ ...value, negativePrompt: negative.value }));
  }

  const seedInput = supports(spec, "seed")
    ? el("input", {
        class: "input",
        type: "text",
        id: "image-seed",
        inputmode: "numeric",
        maxlength: 10,
        value: value.seed,
        placeholder: t("image.options.random"),
        "aria-label": t("image.options.seed"),
      })
    : null;
  const lockSeed = supports(spec, "seed")
    ? el("input", { type: "checkbox", id: "image-lock-seed", checked: value.lockSeed })
    : null;
  if (seedInput && lockSeed) {
    seedInput.addEventListener("change", () => update({ ...value, seed: seedInput.value.trim() }));
    lockSeed.addEventListener("change", () => update({ ...value, lockSeed: lockSeed.checked }));
    const reroll = el("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("image.options.random"),
    });
    reroll.addEventListener("click", () => {
      seedInput.value = randomSeed();
      lockSeed.checked = true;
      update({ ...value, seed: seedInput.value, lockSeed: true });
    });
    body.append(
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "image-seed", text: t("image.options.seed") }),
        el("div", { class: "seed-row" }, [seedInput, reroll]),
        el("div", { class: "checkbox-row" }, [
          lockSeed,
          el("label", { for: "image-lock-seed", text: t("image.options.lockSeed") }),
        ]),
      ])
    );
  }

  const style = supports(spec, "style")
    ? el("select", { class: "input", id: "image-style" }, [
        el("option", { value: "", text: t("image.options.default") }),
        el("option", { value: "vivid", text: t("image.options.vivid") }),
        el("option", { value: "natural", text: t("image.options.natural") }),
      ])
    : null;
  if (style) {
    style.value = value.style;
    style.addEventListener("change", () => update({ ...value, style: style.value }));
  }

  const quality = supports(spec, "quality")
    ? el("select", { class: "input", id: "image-quality" }, [
        el("option", { value: "", text: t("image.options.default") }),
        el("option", { value: "standard", text: t("image.options.standard") }),
        el("option", { value: "high", text: t("image.options.high") }),
      ])
    : null;
  if (quality) {
    quality.value = value.quality;
    quality.addEventListener("change", () => update({ ...value, quality: quality.value }));
  }

  body.append(
    el("div", { class: "field-row" }, [
      el("div", { class: "field" }, [
        el("label", { class: "label", for: "image-count", text: t("image.options.count") }),
        countInput,
      ]),
      style
        ? el("div", { class: "field" }, [
            el("label", { class: "label", for: "image-style", text: t("image.options.style") }),
            style,
          ])
        : null,
      quality
        ? el("div", { class: "field" }, [
            el("label", { class: "label", for: "image-quality", text: t("image.options.quality") }),
            quality,
          ])
        : null,
    ]),
    negative
      ? el("div", { class: "field" }, [
          el("label", { class: "label", for: "image-negative", text: t("image.options.negative") }),
          negative,
        ])
      : null
  );

  const reset = el("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("image.options.reset"),
  });
  reset.addEventListener("click", () => {
    const next = onReset();
    panel.replaceWith(buildOptionsPanel({ entry, options: next, onChange, onReset }));
    onChange(next);
  });
  body.append(el("div", { class: "card-actions" }, [reset]));

  panel.append(summary, body);
  return panel;
}

export function buildJobCard({ startedAt = Date.now(), count = 1, onCancel } = {}) {
  const elapsed = el("span", { class: "image-job-elapsed", text: "0.0 s" });
  const cancel = el("button", {
    class: "btn",
    type: "button",
    text: t("image.cancel"),
  });
  cancel.addEventListener("click", () => {
    cancel.disabled = true;
    if (onCancel) onCancel();
  });
  const node = el(
    "div",
    { class: "image-job", role: "status", "aria-live": "polite" },
    [
      el("span", { class: "image-job-spinner", "aria-hidden": "true" }),
      el("span", { class: "image-job-text", text: t("image.generating", { count }) }),
      elapsed,
      cancel,
    ]
  );
  const timer = window.setInterval(() => {
    elapsed.textContent = `${((Date.now() - startedAt) / 1000).toFixed(1)} s`;
  }, 100);
  return {
    element: node,
    stop() {
      window.clearInterval(timer);
    },
  };
}

export function buildImageError({ message, onRetry, onAnother, onDismiss } = {}) {
  const node = el("div", { class: "error-panel image-error", role: "alert" }, [
    el("p", { class: "error-title", text: t("image.error.title") }),
    el("p", { class: "error-text", text: message || t("image.error.generic") }),
    el("div", { class: "error-actions" }, [
      onRetry
        ? el("button", {
            class: "btn",
            type: "button",
            text: t("common.retry"),
            on: { click: onRetry },
          })
        : null,
      onAnother
        ? el("button", {
            class: "btn btn-primary",
            type: "button",
            text: t("image.tryAnother"),
            on: { click: onAnother },
          })
        : null,
      onDismiss
        ? el("button", {
            class: "btn btn-quiet",
            type: "button",
            text: t("common.dismiss"),
            on: { click: onDismiss },
          })
        : null,
    ]),
  ]);
  return node;
}

function actionButton(iconName, label, handler, { primary = false } = {}) {
  const button = el(
    "button",
    {
      class: `btn btn-sm ${primary ? "btn-primary" : "btn-quiet"} image-action`,
      type: "button",
      "aria-label": label,
      title: label,
    },
    [icon(iconName, { size: 14 }), el("span", { class: "btn-label", text: label })]
  );
  button.addEventListener("click", handler);
  return button;
}

export async function buildImageCard(record, {
  onOpen,
  onDownload,
  onCopy,
  onRegenerate,
  onVary,
  onAnother,
  onUsePrompt,
} = {}) {
  const provider = imageProviderInfo(record.provider);
  const url = imageObjectUrl(record);
  const image = el("img", {
    class: "image-card-img",
    src: url,
    alt: imageAltText(record, t),
    width: record.width || undefined,
    height: record.height || undefined,
    loading: "lazy",
    decoding: "async",
  });
  const openButton = el(
    "button",
    {
      class: "image-open",
      type: "button",
      "aria-label": t("image.action.open"),
      title: t("image.action.open"),
    },
    [image]
  );
  openButton.addEventListener("click", () => onOpen && onOpen());

  const meta = [
    provider ? provider.name : record.provider,
    record.model,
    record.width && record.height ? `${record.width} x ${record.height}` : "",
    record.seed !== null && record.seed !== undefined ? t("image.seedValue", { seed: record.seed }) : "",
  ].filter(Boolean);

  const actions = el("div", { class: "image-actions" }, [
    actionButton("download", t("image.action.download"), () => onDownload && onDownload(record)),
    actionButton("clipboard", t("image.action.copy"), () => onCopy && onCopy(record)),
    actionButton("external", t("image.action.open"), () => onOpen && onOpen()),
    actionButton("refresh", t("image.action.regenerate"), () => onRegenerate && onRegenerate(record)),
    actionButton("spark", t("image.action.vary"), () => onVary && onVary(record)),
    actionButton("settings", t("image.action.another"), () => onAnother && onAnother(record)),
    actionButton("edit", t("image.action.usePrompt"), () => onUsePrompt && onUsePrompt(record)),
  ]);

  return el("figure", { class: "image-card", "data-image-id": record.id }, [
    openButton,
    el("figcaption", { class: "image-caption" }, [
      el("p", { class: "image-prompt", text: record.prompt || t("image.altFallback") }),
      record.revisedPrompt
        ? el("p", { class: "image-revised", text: t("image.revisedPrompt", { prompt: record.revisedPrompt }) })
        : null,
      el("p", { class: "image-meta", text: meta.join("  /  ") }),
      actions,
    ]),
  ]);
}

export function downloadRecord(record, index = 1) {
  if (!record || !record.blob) return;
  const url = imageObjectUrl(record);
  const link = el("a", { href: url, download: imageFilename(record, index) });
  document.body.append(link);
  link.click();
  link.remove();
}

export async function copyRecord(record) {
  if (!record || !record.blob) return false;
  if (!navigator.clipboard || typeof window.ClipboardItem === "undefined") return false;
  try {
    await navigator.clipboard.write([new window.ClipboardItem({ [record.blob.type]: record.blob })]);
    return true;
  } catch (error) {
    return false;
  }
}

/** Full size dialog. Escape closes, left and right move between images. */
export function openLightbox(records, startIndex = 0, { onUsePrompt, onDownload } = {}) {
  const list = (records || []).filter(Boolean);
  if (!list.length) return null;
  let index = Math.max(0, Math.min(list.length - 1, startIndex));
  const dialog = el("dialog", {
    class: "dialog image-lightbox",
    id: "image-lightbox",
    "aria-labelledby": "image-lightbox-title",
  });
  const title = el("h2", { class: "dialog-title", id: "image-lightbox-title" });
  const counter = el("p", { class: "image-lightbox-counter" });
  const image = el("img", { class: "image-lightbox-img" });
  const prompt = el("p", { class: "image-lightbox-prompt" });
  const prev = el("button", {
    class: "btn btn-icon",
    type: "button",
    "aria-label": t("image.previous"),
    title: t("image.previous"),
  }, [icon("arrowDown", { size: 16, className: "icon rotate-quarter" })]);
  const next = el("button", {
    class: "btn btn-icon",
    type: "button",
    "aria-label": t("image.next"),
    title: t("image.next"),
  }, [icon("arrowDown", { size: 16, className: "icon rotate-three-quarter" })]);
  const close = el("button", {
    class: "btn",
    type: "button",
    text: t("common.close"),
    on: { click: () => closeDialog() },
  });
  const use = el("button", {
    class: "btn",
    type: "button",
    text: t("image.action.usePrompt"),
  });
  const download = el("button", {
    class: "btn",
    type: "button",
    text: t("image.action.download"),
  });

  const paint = () => {
    const record = list[index];
    title.textContent = t("image.lightbox.title");
    counter.textContent = t("image.counter", { index: index + 1, total: list.length });
    image.src = imageObjectUrl(record);
    image.alt = imageAltText(record, t);
    image.width = record.width || undefined;
    image.height = record.height || undefined;
    prompt.textContent = record.prompt || "";
    prev.disabled = list.length < 2;
    next.disabled = list.length < 2;
    use.onclick = () => {
      if (onUsePrompt) onUsePrompt(record);
      closeDialog();
    };
    download.onclick = () => {
      if (onDownload) onDownload(record, index + 1);
      else downloadRecord(record, index + 1);
    };
  };

  const closeDialog = () => {
    if (typeof dialog.close === "function") dialog.close();
    dialog.remove();
  };

  prev.addEventListener("click", () => {
    index = (index - 1 + list.length) % list.length;
    paint();
  });
  next.addEventListener("click", () => {
    index = (index + 1) % list.length;
    paint();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      index = (index - 1 + list.length) % list.length;
      paint();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      index = (index + 1) % list.length;
      paint();
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog();
  });

  paint();
  dialog.append(
    el("div", { class: "image-lightbox-head" }, [title, counter]),
    el("div", { class: "image-lightbox-stage" }, [prev, image, next]),
    prompt,
    el("div", { class: "dialog-actions" }, [use, download, close])
  );
  document.body.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "open");
  close.focus();
  return dialog;
}

export function releaseRecordUrl(record) {
  if (record && record.id) releaseImageUrl(record.id);
}
