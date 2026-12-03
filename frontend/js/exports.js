/**
 * Chat export formats.
 *
 * Every builder takes only chats and metadata. Keys live in the vault and are
 * not part of a chat record, so no export path can include one. HTML exports
 * are self-contained, use no scripts, and escape message text unless a
 * sanitizing renderer is supplied.
 */
import { escapeHtml } from "./ui/dom.js";

export const EXPORT_FORMATS = Object.freeze(["html", "text", "pdf"]);

export const FORMAT_EXTENSIONS = Object.freeze({
  html: "html",
  text: "txt",
  pdf: "pdf",
});

function roleLabel(message, t) {
  if (message.role === "user") return t("export.you");
  if (message.role === "system-note") return t("export.note");
  return t("export.assistant");
}

function isoDate(value) {
  const date = new Date(Number(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function chatToText(chat, t, { includeDetails = true } = {}) {
  const lines = [String(chat.title || ""), "=".repeat(Math.max(3, String(chat.title || "").length)), ""];
  for (const message of chat.messages || []) {
    lines.push(`[${roleLabel(message, t)}] ${isoDate(message.createdAt)}`);
    lines.push(
      message.images && message.images.length
        ? String(message.imagePrompt || message.content || "") + " " + t("image.exportNote")
        : String(message.content || "")
    );
    if (includeDetails && message.details) {
      const parts = [];
      if (message.details.model) parts.push(message.details.model);
      if (message.details.provider) parts.push(message.details.provider);
      if (message.details.autoSwitch) parts.push(t("details.autoSwitch"));
      if (parts.length) lines.push(`(${parts.join(", ")})`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function chatsToText(chats, t) {
  return (Array.isArray(chats) ? chats : [])
    .map((chat) => chatToText(chat, t))
    .join("\n\n")
    .trimEnd() + "\n";
}

function styleBlock() {
  return `:root{color-scheme:light dark}body{margin:0;padding:2rem 1rem;font:16px/1.6 system-ui,sans-serif;background:#ffffff;color:#16181b}
main{max-width:46rem;margin:0 auto}h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:2rem}
.message{margin:0 0 1.5rem}.role{font-size:.8rem;text-transform:uppercase;letter-spacing:.04em;color:#5a6169}
pre{overflow:auto;padding:.75rem;border:1px solid #ccd1d6;border-radius:4px;background:#f5f6f7}
figure{margin:.75rem 0}img{max-width:100%;height:auto;border-radius:4px}
figcaption{font-size:.85rem;color:#5a6169;margin-top:.35rem}
table{border-collapse:collapse}td,th{border:1px solid #ccd1d6;padding:.25rem .5rem}
@media (prefers-color-scheme:dark){body{background:#0f1211;color:#eceeed}.role{color:#a9b1b8}
pre,td,th{border-color:#3a4248}pre{background:#171b1a}}`;
}

/**
 * Build a standalone HTML file. `render` is optional and must return already
 * sanitized HTML; without it message text is escaped.
 */
export function chatsToHtml(chats, t, { render = null, title = "", imageMap = null } = {}) {
  const body = [];
  for (const chat of Array.isArray(chats) ? chats : []) {
    body.push(`<h1>${escapeHtml(chat.title || "")}</h1>`);
    for (const message of chat.messages || []) {
      const role = roleLabel(message, t);
      let content;
      if (render) {
        try {
          content = render(String(message.content || ""));
        } catch (error) {
          content = `<p>${escapeHtml(message.content || "")}</p>`;
        }
      } else {
        content = `<p>${escapeHtml(message.content || "")}</p>`;
      }
      let images = "";
      if (imageMap && Array.isArray(message.images)) {
        for (const id of message.images) {
          const image = imageMap[id];
          if (!image || !image.src) continue;
          images += `<figure><img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt || "")}" loading="lazy" />${
            image.prompt ? `<figcaption>${escapeHtml(image.prompt)}</figcaption>` : ""
          }</figure>`;
        }
      }
      body.push(
        `<article class="message message-${escapeHtml(message.role)}"><p class="role">${escapeHtml(role)}</p>${content}${images}</article>`
      );
    }
  }
  const heading = title || t("export.title");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(heading)}</title>
<style>${styleBlock()}</style>
</head><body><main>${body.join("\n")}</main></body></html>
`;
}

export function exportFilename(chat, format, stamp = new Date()) {
  const base = String((chat && chat.title) || "chat")
    .replace(/[^\w\- ]+/g, "")
    .trim()
    .slice(0, 60) || "chat";
  const date = stamp.toISOString().slice(0, 10);
  return `switchyard-${base.replace(/\s+/g, "-")}-${date}.${FORMAT_EXTENSIONS[format] || "txt"}`;
}

/** Plain text describing what an export contains, for the dialog. */
export function exportSummary({ format, chatCount }, t) {
  return t("export.includes", {
    format: t(`export.format.${format}`),
    count: chatCount,
  });
}
