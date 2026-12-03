/** Shared page bootstrap for the static pages. */
import { initLayout } from "./ui/layout.js";
import { showToast } from "./ui/toast.js";
import { onLanguageChange, t } from "./i18n.js";
import { openWalkthrough } from "./walkthrough.js";
import { shortcutCommands } from "./commands.js";
import { clear, el } from "./ui/dom.js";
import { createJsonArea, getLocalStorage, loadProviderConfigs, loadSettings } from "./storage.js";
import { providerName } from "./providers.js";
import { APP_VERSION } from "./version.js";
import { buildDiagnostics, readErrors, looksSafe } from "./diagnostics.js";
import { getThemeChoice } from "./theme.js";
import { getLanguage } from "./i18n.js";
import { LANGUAGES } from "./i18n.js";
import { copyToClipboard } from "./ui/dom.js";

/** The Help page shortcut table is built from the command registry. */
function paintShortcuts() {
  const body = document.getElementById("shortcut-rows");
  if (!body) return;
  clear(body);
  const settings = loadSettings(createJsonArea(getLocalStorage()));
  for (const entry of shortcutCommands(settings)) {
    body.append(
      el("tr", {}, [
        el("th", { scope: "row" }, [el("kbd", { text: entry.shortcut })]),
        el("td", { text: entry.label }),
      ])
    );
  }
  body.append(
    el("tr", {}, [
      el("th", { scope: "row" }, [el("kbd", { text: "Enter" })]),
      el("td", { text: t("chat.send.title") }),
    ]),
    el("tr", {}, [
      el("th", { scope: "row" }, [el("kbd", { text: "Escape" })]),
      el("td", { text: t("common.close") }),
    ])
  );
}

function start() {
  const area = createJsonArea(getLocalStorage());
  initLayout({ area });
  paintShortcuts();
  onLanguageChange(() => paintShortcuts());
  const yearNode = document.getElementById("footer-year");
  if (yearNode) yearNode.textContent = String(new Date().getFullYear());
  const versionNode = document.getElementById("footer-version");
  if (versionNode) versionNode.textContent = APP_VERSION;
  window.addEventListener("offline", () => {
    showToast(t("a11y.offline"), { kind: "warn" });
  });
  const restart = document.getElementById("restart-walkthrough");
  if (restart) {
    restart.hidden = false;
    restart.addEventListener("click", () => openWalkthrough({ area }));
  }
  setupDiagnostics(area);
}

function setupDiagnostics(area) {
  const button = document.getElementById("copy-diagnostics");
  if (!button) return;
  const preview = document.getElementById("diagnostics-preview");
  const note = document.getElementById("diagnostics-note");
  let report = "";
  const build = () => {
    const settings = loadSettings(area);
    const providers = Object.keys(loadProviderConfigs(area)).map((id) => providerName(id));
    return buildDiagnostics({
      version: APP_VERSION,
      userAgent: navigator.userAgent,
      language: getLanguage(),
      theme: getThemeChoice(),
      features: [
        settings.keyStorageMode,
        settings.dyslexiaFont ? "readable-font" : "default-font",
        settings.tabTitleStatus ? "tab-status" : "no-tab-status",
        `${LANGUAGES.length}-languages`,
      ],
      providers,
      errors: readErrors(area),
    });
  };
  button.addEventListener("click", async () => {
    if (!report) {
      report = build();
      if (preview) preview.textContent = report;
      if (note) note.textContent = t("diagnostics.previewNote");
      button.textContent = t("diagnostics.copy");
      if (preview) preview.focus();
      return;
    }
    if (!looksSafe(report)) {
      if (note) note.textContent = t("diagnostics.unsafe");
      return;
    }
    const copied = await copyToClipboard(report);
    showToast(copied ? t("diagnostics.copied") : t("chat.toast.copyBlocked"), {
      kind: copied ? "info" : "warn",
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
