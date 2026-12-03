/**
 * Code block helpers: language label, wrap, line numbers and download names.
 */
export const CODE_PREFS_KEY = "switchyard.codePrefs";

export const EXTENSIONS = Object.freeze({
  bash: "sh",
  shell: "sh",
  sh: "sh",
  zsh: "sh",
  console: "txt",
  c: "c",
  cpp: "cpp",
  "c++": "cpp",
  csharp: "cs",
  "c#": "cs",
  css: "css",
  csv: "csv",
  diff: "diff",
  dockerfile: "dockerfile",
  go: "go",
  html: "html",
  ini: "ini",
  java: "java",
  javascript: "js",
  js: "js",
  json: "json",
  jsx: "jsx",
  kotlin: "kt",
  lua: "lua",
  markdown: "md",
  md: "md",
  php: "php",
  plaintext: "txt",
  text: "txt",
  python: "py",
  py: "py",
  ruby: "rb",
  rust: "rs",
  sql: "sql",
  swift: "swift",
  toml: "toml",
  ts: "ts",
  tsx: "tsx",
  typescript: "ts",
  xml: "xml",
  yaml: "yaml",
  yml: "yml",
});

export function normalizeLanguage(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return "";
  return EXTENSIONS[text] ? text : text.replace(/[^a-z0-9+#]/g, "").slice(0, 20);
}

export function extensionFor(language) {
  const key = normalizeLanguage(language);
  return EXTENSIONS[key] || "txt";
}

export function downloadName(language, index = 1) {
  const safeIndex = Math.max(1, Number(index) || 1);
  return `snippet-${safeIndex}.${extensionFor(language)}`;
}

export function readCodePreferences(area) {
  const raw = area.get(CODE_PREFS_KEY, {});
  const source = raw && typeof raw === "object" ? raw : {};
  return { wrap: Boolean(source.wrap), lineNumbers: Boolean(source.lineNumbers) };
}

export function saveCodePreferences(area, prefs) {
  const clean = {
    wrap: Boolean(prefs && prefs.wrap),
    lineNumbers: Boolean(prefs && prefs.lineNumbers),
  };
  area.set(CODE_PREFS_KEY, clean);
  return clean;
}

/** Insert line numbers into a code element as separate, non selectable spans. */
export function addLineNumbers(code) {
  const raw = code.dataset.rawText !== undefined ? code.dataset.rawText : String(code.textContent || "");
  if (code.dataset.rawText === undefined) code.dataset.rawText = raw;
  const lines = raw.split("\n");
  if (!code.querySelector(".code-line")) {
    while (code.firstChild) code.removeChild(code.firstChild);
    for (const line of lines) {
      const span = document.createElement("span");
      span.className = "code-line";
      span.textContent = line || " ";
      code.append(span);
    }
  }
  code.dataset.lineCount = String(lines.length);
  code.classList.add("has-line-numbers");
  return lines.length;
}

export function clearLineNumbers(code) {
  code.classList.remove("has-line-numbers");
  delete code.dataset.lineCount;
  if (code.dataset.rawText !== undefined) {
    code.textContent = code.dataset.rawText;
  }
}

/** The original code, whether or not line spans are present. */
export function codeText(code) {
  if (!code) return "";
  return code.dataset.rawText !== undefined ? code.dataset.rawText : String(code.textContent || "");
}
