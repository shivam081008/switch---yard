import test from "node:test";
import assert from "node:assert/strict";

import { JSDOM } from "jsdom";

import { marked } from "../js/vendor/marked.esm.js";
import createDOMPurify from "../js/vendor/purify.es.mjs";
import { createMarkdownRenderer, SANITIZE_CONFIG } from "../js/markdown.js";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const purifier = createDOMPurify(dom.window);
const renderer = createMarkdownRenderer({ markedInstance: marked, purifier });

function render(markdown) {
  const host = dom.window.document.createElement("div");
  host.innerHTML = renderer.render(markdown);
  return host;
}

test("plain markdown becomes sanitized html", () => {
  const host = render("# Title\n\nSome **bold** text and `code`.");
  assert.equal(host.querySelector("h1").textContent, "Title");
  assert.equal(host.querySelector("strong").textContent, "bold");
  assert.equal(host.querySelector("code").textContent, "code");
});

test("script tags are removed", () => {
  const host = render("<script>alert('xss')</script>\n\nAfter");
  assert.equal(host.querySelector("script"), null);
  assert.match(host.textContent, /After/);
});

test("event handler attributes are removed", () => {
  const host = render('<img src="x" onerror="alert(1)">\n\n<div onclick="alert(2)">text</div>');
  assert.equal(host.querySelector("img"), null);
  assert.equal(host.querySelector("[onclick]"), null);
  assert.equal(host.innerHTML.includes("onerror"), false);
});

test("javascript and data links are neutralized", () => {
  const host = render(
    "[one](javascript:alert(1)) [two](data:text/html;base64,PHNjcmlwdD4=) [three](vbscript:msgbox(1))"
  );
  for (const anchor of host.querySelectorAll("a")) {
    const href = anchor.getAttribute("href") || "";
    assert.equal(/^(javascript|data|vbscript):/i.test(href), false);
  }
});

test("svg payloads and iframes are removed", () => {
  const host = render(
    '<svg onload="alert(1)"><circle r="10"></circle></svg>\n\n<iframe src="https://example.com"></iframe>'
  );
  assert.equal(host.querySelector("svg"), null);
  assert.equal(host.querySelector("iframe"), null);
});

test("style tags and style attributes are removed", () => {
  const host = render('<style>body { background: red }</style>\n\n<p style="color:red">text</p>');
  assert.equal(host.querySelector("style"), null);
  assert.equal(host.querySelector("[style]"), null);
});

test("forms and inputs are removed", () => {
  const host = render('<form action="https://example.com"><input name="q"><button>go</button></form>');
  assert.equal(host.querySelector("form"), null);
  assert.equal(host.querySelector("input"), null);
  assert.equal(host.querySelector("button"), null);
});

test("safe links open in a new tab with a safe relation", () => {
  const host = render("[Example](https://example.com/page)");
  const anchor = host.querySelector("a");
  assert.ok(anchor);
  assert.equal(anchor.getAttribute("href"), "https://example.com/page");
  assert.equal(anchor.getAttribute("target"), "_blank");
  assert.match(anchor.getAttribute("rel") || "", /noopener/);
  assert.match(anchor.getAttribute("rel") || "", /noreferrer/);
});

test("relative links lose their href because only http and https are allowed", () => {
  const host = render("[Settings](/settings)");
  const anchor = host.querySelector("a");
  assert.ok(anchor);
  assert.equal(anchor.hasAttribute("href"), false);
});

test("mailto links stay usable", () => {
  const host = render("[Mail](mailto:someone@example.com)");
  const anchor = host.querySelector("a");
  assert.equal(anchor.getAttribute("href"), "mailto:someone@example.com");
  assert.equal(anchor.getAttribute("target"), "_blank");
});

test("code blocks are preserved with their language class", () => {
  const host = render("```js\nconst answer = 42;\n```");
  const code = host.querySelector("pre > code");
  assert.ok(code);
  assert.match(code.textContent, /const answer = 42/);
  assert.match(code.className, /language-js/);
});

test("tables and lists render", () => {
  const host = render("| A | B |\n| - | - |\n| 1 | 2 |\n\n- one\n- two");
  assert.equal(host.querySelectorAll("table").length, 1);
  assert.equal(host.querySelectorAll("li").length, 2);
});

test("nested and unusual payloads stay inert", () => {
  const host = render(
    '<details open ontoggle="alert(1)"><summary>more</summary><script>alert(2)</script></details>'
  );
  assert.equal(host.querySelector("script"), null);
  assert.equal(host.querySelector("[ontoggle]"), null);
});

test("the sanitizer configuration forbids dangerous tags", () => {
  assert.ok(SANITIZE_CONFIG.FORBID_TAGS.includes("script"));
  assert.ok(SANITIZE_CONFIG.FORBID_TAGS.includes("iframe"));
  assert.ok(SANITIZE_CONFIG.FORBID_TAGS.includes("svg"));
  assert.equal(SANITIZE_CONFIG.ALLOW_DATA_ATTR, false);
});

test("the renderer refuses to run without a parser or sanitizer", () => {
  assert.throws(() => createMarkdownRenderer({ markedInstance: null, purifier }));
  assert.throws(() => createMarkdownRenderer({ markedInstance: marked, purifier: null }));
});

test("empty input renders an empty string", () => {
  assert.equal(render("").innerHTML, "");
});
