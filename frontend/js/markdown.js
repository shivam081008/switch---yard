/**
 * Markdown rendering for model output.
 *
 * The parser output always passes through DOMPurify. A sanitize hook forces
 * links to open in a new tab with a safe relation, and removes anything that is
 * not http, https or mailto so javascript and data URLs cannot survive.
 */
export const ALLOWED_URI = /^(?:(?:https?|mailto):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

export const SANITIZE_CONFIG = Object.freeze({
  ALLOWED_TAGS: [
    "a",
    "b",
    "blockquote",
    "br",
    "code",
    "dd",
    "del",
    "details",
    "div",
    "dl",
    "dt",
    "em",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "i",
    "kbd",
    "li",
    "ol",
    "p",
    "pre",
    "s",
    "span",
    "strong",
    "sub",
    "summary",
    "sup",
    "table",
    "tbody",
    "td",
    "th",
    "thead",
    "tr",
    "ul",
  ],
  ALLOWED_ATTR: ["href", "title", "class", "lang", "dir", "colspan", "rowspan", "scope"],
  FORBID_TAGS: [
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "option",
    "link",
    "meta",
    "base",
    "svg",
    "math",
    "template",
    "audio",
    "video",
    "img",
    "source",
    "track",
  ],
  FORBID_ATTR: [
    "style",
    "src",
    "srcset",
    "formaction",
    "xlink:href",
    "onerror",
    "onload",
    "onclick",
    "onmouseover",
    "onfocus",
    "onbegin",
  ],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: ALLOWED_URI,
  KEEP_CONTENT: true,
  RETURN_TRUSTED_TYPE: false,
  SANITIZE_DOM: true,
});

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

function hardenLink(node) {
  const href = node.getAttribute("href") || "";
  if (!SAFE_LINK.test(href.trim())) {
    node.removeAttribute("href");
  }
  node.setAttribute("target", "_blank");
  node.setAttribute("rel", "noopener noreferrer");
}

/**
 * Build a renderer around the vendored parser and sanitizer.
 * Both are injected so the same pipeline can run under node in tests.
 */
export function createMarkdownRenderer({ markedInstance, purifier }) {
  if (!markedInstance || typeof markedInstance.parse !== "function") {
    throw new Error("A markdown parser instance is required.");
  }
  if (!purifier || typeof purifier.sanitize !== "function") {
    throw new Error("A sanitizer instance is required.");
  }
  if (typeof purifier.addHook === "function") {
    purifier.addHook("afterSanitizeAttributes", (node) => {
      if (node && node.tagName === "A") {
        hardenLink(node);
      }
    });
  }
  const parse = (text) => {
    const source = String(text || "");
    const html = markedInstance.parse(source, { gfm: true, breaks: true, async: false });
    return purifier.sanitize(html, SANITIZE_CONFIG);
  };
  return { render: parse };
}

let cachedRenderer = null;

export async function loadMarkdownRenderer() {
  if (cachedRenderer) return cachedRenderer;
  const [{ marked }, purified] = await Promise.all([
    import("./vendor/marked.esm.js"),
    import("./vendor/purify.es.mjs"),
  ]);
  cachedRenderer = createMarkdownRenderer({
    markedInstance: marked,
    purifier: purified.default,
  });
  return cachedRenderer;
}

export function resetRendererCache() {
  cachedRenderer = null;
}
