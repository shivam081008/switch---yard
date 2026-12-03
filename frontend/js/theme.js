/**
 * Theme choice handling. The initial paint is handled by theme-init.js.
 */
export const THEME_KEY = "switchyard.theme";
export const THEMES = Object.freeze(["light", "dark", "contrast", "system"]);

const listeners = new Set();
let mediaQuery = null;
let contrastQuery = null;
let currentChoice = "system";

function readChoice() {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark" || stored === "contrast" || stored === "system") {
      return stored;
    }
  } catch (error) {
    /* storage can be blocked, fall back to the system choice */
  }
  return "system";
}

/**
 * Read the saved theme choice from a storage area. The key is written as a
 * plain string (theme-init.js reads it that way before first paint), so it
 * has to be read with getRaw; the JSON parsing get() would discard it.
 */
export function readStoredTheme(area) {
  let stored = null;
  try {
    stored = area && area.getRaw ? area.getRaw(THEME_KEY) : null;
  } catch (error) {
    stored = null;
  }
  if (THEMES.includes(stored)) return stored;
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (THEMES.includes(parsed)) return parsed;
    } catch (error) {
      /* not a JSON value, keep looking */
    }
  }
  return null;
}

export function resolveTheme(choice) {
  if (choice === "light" || choice === "dark" || choice === "contrast") return choice;
  try {
    if (window.matchMedia("(prefers-contrast: more)").matches) return "contrast";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch (error) {
    return "light";
  }
}

export function applyTheme(choice) {
  currentChoice = THEMES.includes(choice) ? choice : "system";
  const resolved = resolveTheme(currentChoice);
  document.documentElement.setAttribute("data-theme", resolved);
  document.documentElement.setAttribute("data-theme-choice", currentChoice);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute(
      "content",
      resolved === "dark" ? "#0f1211" : resolved === "contrast" ? "#000000" : "#f7f6f3"
    );
  }
  listeners.forEach((listener) => listener(currentChoice, resolved));
  return resolved;
}

export function setTheme(choice, { persist = true } = {}) {
  const normalized = THEMES.includes(choice) ? choice : "system";
  if (persist) {
    try {
      window.localStorage.setItem(THEME_KEY, normalized);
    } catch (error) {
      /* the theme still applies for this page */
    }
  }
  return applyTheme(normalized);
}

export function getThemeChoice() {
  return currentChoice || readChoice();
}

export function cycleTheme() {
  const order = ["light", "dark", "contrast", "system"];
  const index = order.indexOf(getThemeChoice());
  const next = order[(index + 1) % order.length];
  setTheme(next);
  return next;
}

export function onThemeChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function initTheme() {
  currentChoice = readChoice();
  if (mediaQuery && mediaQuery.removeEventListener) {
    mediaQuery.removeEventListener("change", handleSystemChange);
  }
  try {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    mediaQuery.addEventListener("change", handleSystemChange);
  } catch (error) {
    mediaQuery = null;
  }
  try {
    contrastQuery = window.matchMedia("(prefers-contrast: more)");
    contrastQuery.addEventListener("change", handleSystemChange);
  } catch (error) {
    contrastQuery = null;
  }
  return applyTheme(currentChoice);
}

function handleSystemChange() {
  if (currentChoice === "system") {
    applyTheme("system");
  }
}

export function clearTheme() {
  try {
    window.localStorage.removeItem(THEME_KEY);
  } catch (error) {
    /* nothing to clear */
  }
  applyTheme("system");
}
