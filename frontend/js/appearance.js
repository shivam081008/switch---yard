/**
 * Appearance: accent colour and the dyslexia friendly font.
 *
 * Both are stored in settings, applied on the root element, and set by the
 * small pre-paint script so a saved choice never flashes the default.
 */
export const ACCENTS = Object.freeze([
  { id: "green", nameKey: "accent.green", light: "#0e6b5c", dark: "#4fc3a1", contrast: "#8ff0cf" },
  { id: "blue", nameKey: "accent.blue", light: "#1d4f91", dark: "#7fb3ee", contrast: "#bcd9ff" },
  { id: "teal", nameKey: "accent.teal", light: "#0c5f6b", dark: "#63c7d4", contrast: "#a6ecf4" },
  { id: "orange", nameKey: "accent.orange", light: "#8a4a10", dark: "#f0a866", contrast: "#ffd5ae" },
  { id: "red", nameKey: "accent.red", light: "#8c2f2f", dark: "#ef8f8f", contrast: "#ffc9c9" },
  { id: "slate", nameKey: "accent.slate", light: "#3c4858", dark: "#aebccd", contrast: "#dbe4ee" },
]);

export const DEFAULT_ACCENT = "green";

export function normalizeAccent(value) {
  return ACCENTS.some((accent) => accent.id === value) ? value : DEFAULT_ACCENT;
}

export function accentById(id) {
  return ACCENTS.find((accent) => accent.id === id) || ACCENTS[0];
}

export function applyAccent(value, { documentRef = typeof document === "undefined" ? null : document } = {}) {
  const accent = accentById(normalizeAccent(value));
  if (documentRef && documentRef.documentElement) {
    const root = documentRef.documentElement;
    root.dataset.accent = accent.id;
  }
  return accent.id;
}

export function applyDyslexiaFont(enabled, {
  documentRef = typeof document === "undefined" ? null : document,
} = {}) {
  if (documentRef && documentRef.documentElement) {
    documentRef.documentElement.dataset.readableFont = enabled ? "true" : "false";
  }
  return Boolean(enabled);
}
