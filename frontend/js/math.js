/**
 * Math rendering with a locally vendored KaTeX.
 *
 * KaTeX is loaded only when a message contains math. Output uses its MathML
 * mode, which needs no inline styles and therefore fits the strict Content
 * Security Policy. The result passes through DOMPurify with a MathML allowlist
 * before it reaches the document. Broken input falls back to the raw text.
 */

export const MATH_SANITIZE_CONFIG = Object.freeze({
  ALLOWED_TAGS: [
    "math",
    "semantics",
    "annotation",
    "annotation-xml",
    "mrow",
    "mi",
    "mn",
    "mo",
    "ms",
    "mtext",
    "mspace",
    "msup",
    "msub",
    "msubsup",
    "mfrac",
    "mroot",
    "msqrt",
    "mtable",
    "mtr",
    "mtd",
    "mlabeledtr",
    "munder",
    "mover",
    "munderover",
    "mphantom",
    "mpadded",
    "menclose",
    "mstyle",
    "merror",
    "mglyph",
    "maction",
    "none",
  ],
  ALLOWED_ATTR: [
    "xmlns",
    "display",
    "mathvariant",
    "displaystyle",
    "scriptlevel",
    "stretchy",
    "fence",
    "separator",
    "lspace",
    "rspace",
    "encoding",
    "columnalign",
    "rowspacing",
    "columnspacing",
    "linethickness",
    "movablelimits",
    "accent",
    "accentunder",
    "largeop",
    "symmetric",
    "minsize",
    "maxsize",
    "width",
    "height",
    "depth",
    "voffset",
    "alttext",
    "title",
  ],
  ALLOW_DATA_ATTR: false,
  KEEP_CONTENT: true,
  SANITIZE_DOM: true,
});

const INLINE = /(?<!\\)\$([^$\n]+?)(?<!\\)\$/g;
const BLOCK = /\$\$([\s\S]+?)\$\$/g;

/** True when the text appears to contain inline or block math. */
export function containsMath(text) {
  const value = String(text == null ? "" : text);
  if (!value.includes("$")) return false;
  BLOCK.lastIndex = 0;
  if (BLOCK.test(value)) {
    BLOCK.lastIndex = 0;
    return true;
  }
  BLOCK.lastIndex = 0;
  INLINE.lastIndex = 0;
  const inline = INLINE.test(value);
  INLINE.lastIndex = 0;
  return inline;
}

/**
 * Split text into plain and math segments. `render` is injected so the segment
 * logic can be tested without KaTeX or a DOM.
 */
export function mathSegments(text, render) {
  const value = String(text == null ? "" : text);
  const parts = [];
  let cursor = 0;
  const pattern = /\$\$([\s\S]+?)\$\$|(?<!\\)\$([^$\n]+?)(?<!\\)\$/g;
  let match = pattern.exec(value);
  while (match) {
    if (match.index > cursor) {
      parts.push({ type: "text", value: value.slice(cursor, match.index) });
    }
    const display = Boolean(match[1]);
    const expression = (display ? match[1] : match[2]).trim();
    const html = expression ? render(expression, { display }) : "";
    parts.push(
      html
        ? { type: "math", value: html, expression, display }
        : { type: "text", value: match[0] }
    );
    cursor = match.index + match[0].length;
    match = pattern.exec(value);
  }
  if (cursor < value.length) parts.push({ type: "text", value: value.slice(cursor) });
  return parts;
}

let loader = null;
let cache = null;

/**
 * Resolve the KaTeX API from a dynamic import. The vendored build is UMD:
 * imported as an ES module it sets a global (`self.katex`) and the module
 * namespace comes back empty, so `module.default || module` has no
 * renderToString. Prefer a real export, then fall back to the global.
 */
function resolveKatex(module) {
  const candidates = [
    module && module.default,
    module,
    typeof globalThis !== "undefined" ? globalThis.katex : null,
  ];
  for (const candidate of candidates) {
    if (candidate && typeof candidate.renderToString === "function") return candidate;
  }
  return (module && module.default) || module;
}

/** Load the vendored KaTeX once, only when a message needs it. */
export async function loadKatex() {
  if (cache) return cache;
  if (!loader) {
    loader = Promise.all([
      import("./vendor/katex/katex.min.js"),
      import("./vendor/purify.es.mjs"),
    ])
      .then(([module, purified]) => {
        const katex = resolveKatex(module);
        cache = { katex, purifier: purified.default };
        if (typeof document !== "undefined" && !document.querySelector("link[data-katex]")) {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = "/css/katex.css";
          link.dataset.katex = "true";
          document.head.append(link);
        }
        return cache;
      })
      .catch((error) => {
        loader = null;
        throw error;
      });
  }
  return loader;
}

export function renderMathExpression(katex, expression, { display = false } = {}) {
  try {
    return katex.renderToString(expression, {
      displayMode: Boolean(display),
      throwOnError: true,
      output: "mathml",
      strict: false,
      trust: false,
    });
  } catch (error) {
    return "";
  }
}

/**
 * Replace math in the text nodes of a rendered message. Code, links and
 * existing math are skipped.
 */
export function renderMathInElement(root, { katex, purifier } = {}) {
  if (!root || typeof root.querySelectorAll !== "function" || !katex) return 0;
  const sanitize = (html) =>
    purifier && typeof purifier.sanitize === "function"
      ? purifier.sanitize(html, MATH_SANITIZE_CONFIG)
      : "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest("code, pre, a, .katex, math, .code-block")) return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue || !node.nodeValue.includes("$")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const targets = [];
  while (walker.nextNode()) targets.push(walker.currentNode);
  let count = 0;
  for (const node of targets) {
    if (!containsMath(node.nodeValue)) continue;
    const parts = mathSegments(node.nodeValue, (expression, options) =>
      sanitize(renderMathExpression(katex, expression, options))
    );
    if (!parts.some((part) => part.type === "math")) continue;
    const fragment = document.createDocumentFragment();
    for (const part of parts) {
      if (part.type === "text") {
        fragment.append(document.createTextNode(part.value));
      } else {
        const holder = document.createElement("span");
        holder.className = part.display ? "math-block" : "math-inline";
        holder.innerHTML = part.value;
        fragment.append(holder);
        count += 1;
      }
    }
    node.replaceWith(fragment);
  }
  return count;
}
