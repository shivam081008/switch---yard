/**
 * Saved prompt library.
 *
 * A prompt is reusable user text for the composer: a name, an optional
 * folder, and a body. Bodies may contain {{variables}} that the picker asks
 * the user to fill in before inserting. This is deliberately separate from
 * instruction presets (presets.js): presets set a chat's system prompt,
 * prompts insert text the user sends.
 *
 * Four starter prompts ship with the app, translated like the preset
 * starters; they are virtual (never stored) and can be customised into a
 * stored copy. User prompts live in local storage through the same JSON
 * area the rest of the app uses. Nothing here talks to a server.
 */
export const PROMPTS_KEY = "switchyard.prompts";
export const MAX_PROMPTS = 50;
export const MAX_PROMPT_NAME = 60;
export const MAX_PROMPT_BODY = 4000;
export const MAX_PROMPT_FOLDER = 40;

/** {{name}}, {{ topic }}, {{my-var}} — names start with a letter. */
export const VARIABLE_PATTERN = /\{\{\s*([A-Za-z][A-Za-z0-9_-]{0,39})\s*\}\}/g;

export const STARTER_PROMPTS = Object.freeze([
  {
    id: "starter:summarise",
    nameKey: "prompts.starter.summarise.name",
    bodyKey: "prompts.starter.summarise.body",
    folderKey: "prompts.folder.general",
  },
  {
    id: "starter:explain",
    nameKey: "prompts.starter.explain.name",
    bodyKey: "prompts.starter.explain.body",
    folderKey: "prompts.folder.learning",
  },
  {
    id: "starter:review",
    nameKey: "prompts.starter.review.name",
    bodyKey: "prompts.starter.review.body",
    folderKey: "prompts.folder.code",
  },
  {
    id: "starter:email",
    nameKey: "prompts.starter.email.name",
    bodyKey: "prompts.starter.email.body",
    folderKey: "prompts.folder.writing",
  },
]);

function cleanText(value, max) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function createPromptId() {
  return `prompt:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;
}

/** Variable names in the order they first appear, without duplicates. */
export function extractVariables(body) {
  const names = [];
  const seen = new Set();
  const pattern = new RegExp(VARIABLE_PATTERN.source, "g");
  let match;
  while ((match = pattern.exec(String(body || ""))) !== null) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      names.push(match[1]);
    }
  }
  return names;
}

/** Replace {{variables}} with the given values; unfilled ones stay as-is. */
export function fillVariables(body, values = {}) {
  const pattern = new RegExp(VARIABLE_PATTERN.source, "g");
  return String(body || "").replace(pattern, (match, name) => {
    const value = values[name];
    return value === undefined || value === null || value === "" ? match : String(value);
  });
}

export function normalizePrompt(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = cleanText(raw.name, MAX_PROMPT_NAME);
  const body = String(raw.body || "").trim().slice(0, MAX_PROMPT_BODY);
  if (!name || !body) return null;
  const id = typeof raw.id === "string" && raw.id ? raw.id.slice(0, 80) : createPromptId();
  return {
    id,
    name,
    folder: cleanText(raw.folder, MAX_PROMPT_FOLDER),
    body,
  };
}

export function loadPrompts(area) {
  const raw = area.get(PROMPTS_KEY, []);
  return (Array.isArray(raw) ? raw : []).map(normalizePrompt).filter(Boolean).slice(0, MAX_PROMPTS);
}

export function savePrompts(area, list) {
  const seen = new Set();
  const clean = [];
  for (const item of Array.isArray(list) ? list : []) {
    const prompt = normalizePrompt(item);
    if (!prompt || seen.has(prompt.id)) continue;
    seen.add(prompt.id);
    clean.push(prompt);
    if (clean.length >= MAX_PROMPTS) break;
  }
  area.set(PROMPTS_KEY, clean);
  return clean;
}

export function starterPrompts(t) {
  return STARTER_PROMPTS.map((entry) => ({
    id: entry.id,
    name: t(entry.nameKey),
    body: t(entry.bodyKey),
    folder: t(entry.folderKey),
    starter: true,
  }));
}

/** Prompts shown in the picker: the starters first, then stored prompts. */
export function allPrompts(area, t) {
  return [...starterPrompts(t), ...loadPrompts(area)];
}

export function validatePrompt({ name, folder, body }) {
  const cleanName = cleanText(name, MAX_PROMPT_NAME);
  if (!cleanName) return { ok: false, reason: "name" };
  const cleanBody = String(body || "").trim();
  if (!cleanBody) return { ok: false, reason: "body" };
  return {
    ok: true,
    prompt: {
      name: cleanName,
      folder: cleanText(folder, MAX_PROMPT_FOLDER),
      body: cleanBody.slice(0, MAX_PROMPT_BODY),
    },
  };
}

/** Group prompts by folder: ungrouped first, then folders A to Z. */
export function groupPrompts(prompts) {
  const groups = new Map();
  for (const prompt of Array.isArray(prompts) ? prompts : []) {
    const folder = prompt.folder || "";
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(prompt);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === "") return -1;
      if (b === "") return 1;
      return a.localeCompare(b);
    })
    .map(([folder, items]) => ({ folder, items }));
}

function foldText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Case- and accent-insensitive substring match on name, folder and body. */
export function searchPrompts(prompts, query) {
  const term = foldText(query).trim();
  if (!term) return Array.isArray(prompts) ? [...prompts] : [];
  return (Array.isArray(prompts) ? prompts : []).filter((prompt) =>
    [prompt.name, prompt.folder, prompt.body].some((field) => foldText(field).includes(term))
  );
}
