/**
 * Chat instruction presets.
 *
 * A preset is a name plus a plain system prompt. Four starter presets ship with
 * the app; users can create, edit and delete their own. Applying a preset writes
 * the chat's own system prompt, it never changes global settings.
 */
export const PRESETS_KEY = "switchyard.presets";
export const MAX_PRESETS = 30;
export const MAX_PRESET_NAME = 60;
export const MAX_PRESET_PROMPT = 4000;

export const STARTER_PRESETS = Object.freeze([
  { id: "general", nameKey: "preset.general.name", promptKey: "preset.general.prompt" },
  { id: "coding", nameKey: "preset.coding.name", promptKey: "preset.coding.prompt" },
  { id: "proofreader", nameKey: "preset.proofreader.name", promptKey: "preset.proofreader.prompt" },
  { id: "simple", nameKey: "preset.simple.name", promptKey: "preset.simple.prompt" },
]);

function cleanText(value, max) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

export function createPresetId() {
  return `preset:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizePreset(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = cleanText(raw.name, MAX_PRESET_NAME);
  const prompt = String(raw.prompt || "").trim().slice(0, MAX_PRESET_PROMPT);
  if (!name || !prompt) return null;
  const id = typeof raw.id === "string" && raw.id ? raw.id.slice(0, 80) : createPresetId();
  return { id, name, prompt };
}

export function loadPresets(area) {
  const raw = area.get(PRESETS_KEY, []);
  return (Array.isArray(raw) ? raw : []).map(normalizePreset).filter(Boolean).slice(0, MAX_PRESETS);
}

export function savePresets(area, list) {
  const seen = new Set();
  const clean = [];
  for (const item of Array.isArray(list) ? list : []) {
    const preset = normalizePreset(item);
    if (!preset || seen.has(preset.id)) continue;
    seen.add(preset.id);
    clean.push(preset);
    if (clean.length >= MAX_PRESETS) break;
  }
  area.set(PRESETS_KEY, clean);
  return clean;
}

export function starterPresets(t) {
  return STARTER_PRESETS.map((entry) => ({
    id: entry.id,
    name: t(entry.nameKey),
    prompt: t(entry.promptKey),
    starter: true,
  }));
}

/** Presets shown in the panel: the four starters first, then user presets. */
export function allPresets(area, t) {
  return [...starterPresets(t), ...loadPresets(area)];
}

/** Applying a preset only touches this chat. */
export function applyPreset(chat, preset) {
  if (!chat || !preset) return chat;
  chat.systemPrompt = String(preset.prompt || "").slice(0, MAX_PRESET_PROMPT);
  return chat;
}

export function validatePreset({ name, prompt }) {
  const cleanName = cleanText(name, MAX_PRESET_NAME);
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanName) return { ok: false, reason: "name" };
  if (!cleanPrompt) return { ok: false, reason: "prompt" };
  if (cleanPrompt.length > MAX_PRESET_PROMPT) return { ok: false, reason: "long" };
  return { ok: true, preset: { name: cleanName, prompt: cleanPrompt } };
}
