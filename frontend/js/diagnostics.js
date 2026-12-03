/**
 * Diagnostics report.
 *
 * The report is built from fixed categories and configuration names. It never
 * reads chat content, keys, titles or request URLs, so the copied text cannot
 * carry private material even if a provider name is unusual.
 */
import { APP_VERSION } from "./version.js";

export const DIAGNOSTICS_KEY = "switchyard.errorLog";
export const MAX_ERRORS = 20;

const CATEGORIES = new Set([
  "network",
  "timeout",
  "rate_limit",
  "key_rejected",
  "request_error",
  "server_error",
  "stream_cut",
  "storage",
  "import",
  "enhance",
  "unknown",
]);

export function normalizeCategory(value) {
  const text = String(value || "").toLowerCase();
  return CATEGORIES.has(text) ? text : "unknown";
}

export function recordError(area, category, now = Date.now(), detail = "") {
  const entries = Array.isArray(area.get(DIAGNOSTICS_KEY, [])) ? area.get(DIAGNOSTICS_KEY, []) : [];
  const entry = {
    category: normalizeCategory(category),
    at: Number(now) || Date.now(),
    detail: String(detail || "").slice(0, 80),
  };
  const next = [entry, ...entries].slice(0, MAX_ERRORS);
  area.set(DIAGNOSTICS_KEY, next);
  return next;
}

export function readErrors(area) {
  const entries = area.get(DIAGNOSTICS_KEY, []);
  return Array.isArray(entries) ? entries.slice(0, MAX_ERRORS) : [];
}

/** Remove query strings and fragments so a URL cannot leak parameters. */
export function stripUrl(value) {
  const text = String(value || "");
  if (!text) return "";
  try {
    const url = new URL(text, "https://example.invalid");
    return `${url.origin === "https://example.invalid" ? "" : url.origin}${url.pathname}`;
  } catch (error) {
    return text.split("?")[0].split("#")[0];
  }
}

export function browserFamily(userAgent) {
  const ua = String(userAgent || "");
  if (/Edg\//.test(ua)) return "Edge";
  if (/OPR\//.test(ua)) return "Opera";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return "Unknown";
}

export function osFamily(userAgent) {
  const ua = String(userAgent || "");
  if (/Windows/.test(ua)) return "Windows";
  if (/Android/.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Mac OS X/.test(ua)) return "macOS";
  if (/Linux/.test(ua)) return "Linux";
  return "Unknown";
}

/**
 * Build the plain text report. Only names and fixed values go in; the caller
 * passes provider names, never keys or model names from user input beyond the
 * configured provider label.
 */
export function buildDiagnostics({
  version = APP_VERSION,
  userAgent = "",
  language = "en",
  theme = "system",
  features = [],
  providers = [],
  errors = [],
  now = Date.now(),
} = {}) {
  const lines = [
    `Switchyard ${version}`,
    `Generated: ${new Date(now).toISOString()}`,
    `Browser: ${browserFamily(userAgent)}`,
    `OS: ${osFamily(userAgent)}`,
    `Language: ${language}`,
    `Theme: ${theme}`,
    `Features: ${features.length ? features.join(", ") : "none"}`,
    `Configured providers: ${providers.length ? providers.join(", ") : "none"}`,
    "",
    `Recent errors (${Math.min(errors.length, MAX_ERRORS)}):`,
  ];
  if (!errors.length) lines.push("none");
  for (const error of errors.slice(0, MAX_ERRORS)) {
    const category = normalizeCategory(error.category);
    const when = new Date(Number(error.at) || 0).toISOString();
    const detail = error.detail ? ` (${stripUrl(error.detail)})` : "";
    lines.push(`${when} ${category}${detail}`);
  }
  lines.push("", "No keys, message text, chat titles or request bodies are included.");
  return lines.join("\n");
}

/** A report can be shown before copying; this checks it has no obvious secret. */
export function looksSafe(text) {
  return !/(?:sk-[A-Za-z0-9]{8,}|gsk_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{10,}|xai-[A-Za-z0-9]{8,}|csk-[A-Za-z0-9]{8,}|https?:\/\/[^\s]*\?)/.test(
    String(text || "")
  );
}
