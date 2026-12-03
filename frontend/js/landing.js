/** Landing page behaviour: theme, language and year. */
import { LANGUAGES, initLanguage, onLanguageChange, setLanguage, t, translateDocument } from "./i18n.js";
import { getThemeChoice, initTheme, onThemeChange, resolveTheme, setTheme } from "./theme.js";
import { applyAccent, applyDyslexiaFont } from "./appearance.js";
import { applyDisplay } from "./display.js";
import { createJsonArea, getLocalStorage, loadSettings, saveSettings } from "./storage.js";

function paintThemeButton(button) {
  if (!button) return;
  const dark = resolveTheme(getThemeChoice()) === "dark";
  button.textContent = dark ? t("header.theme.toLight") : t("header.theme.toDark");
}

function buildLanguageSelect(select, area) {
  if (!select) return;
  select.replaceChildren();
  const auto = document.createElement("option");
  auto.value = "auto";
  auto.textContent = t("settings.language.auto");
  select.append(auto);
  for (const language of LANGUAGES) {
    const option = document.createElement("option");
    option.value = language.code;
    option.textContent = language.nativeName;
    select.append(option);
  }
  const settings = loadSettings(area);
  select.value = settings.language || "auto";
  select.addEventListener("change", () => {
    setLanguage(select.value, { area });
    const current = loadSettings(area);
    saveSettings(area, { ...current, language: select.value });
  });
}

function start() {
  initTheme();
  const area = createJsonArea(getLocalStorage());
  initLanguage({ area });
  const settings = loadSettings(area);
  applyDisplay(settings);
  applyAccent(settings.accent);
  applyDyslexiaFont(settings.dyslexiaFont);

  const themeButton = document.getElementById("public-theme");
  paintThemeButton(themeButton);
  themeButton?.addEventListener("click", () => {
    const next = resolveTheme(getThemeChoice()) === "dark" ? "light" : "dark";
    setTheme(next);
    const current = loadSettings(area);
    saveSettings(area, { ...current, theme: next });
  });
  onThemeChange(() => paintThemeButton(themeButton));

  const select = document.querySelector("[data-language-select]");
  buildLanguageSelect(select, area);
  onLanguageChange(() => {
    translateDocument();
    paintThemeButton(themeButton);
    const current = loadSettings(area);
    if (select) select.value = current.language || "auto";
  });

  const year = document.getElementById("footer-year");
  if (year) year.textContent = String(new Date().getFullYear());
  translateDocument();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
