/**
 * The command registry.
 *
 * Every action in the interface is declared once here with an id, a
 * translation key, search keywords, an optional shortcut, a group and an
 * enabled check. The palette, the global shortcut handler and the Help page
 * all read this list, so they cannot drift apart.
 *
 * A command's run function receives the context built by palette.js:
 * { area, hooks, settings, palette, navigate, saveSettings }.
 */
import { LANGUAGES, LANGUAGE_CHOICE_AUTO, setLanguage, t } from "./i18n.js";
import {
  CHAT_WIDTHS,
  FONT_SIZES,
  applyDisplay,
  normalizeDisplay,
  resetDisplay,
} from "./display.js";
import { getThemeChoice, resolveTheme, setTheme } from "./theme.js";
import { applyAccent, applyDyslexiaFont, ACCENTS } from "./appearance.js";
import { applyOverrides } from "./shortcuts.js";
import { promptThreshold, setThreshold } from "./auto-switch-threshold.js";
import { showToast } from "./ui/toast.js";
import { el } from "./ui/dom.js";
import {
  createChatStore,
  createJsonArea,
  deleteAllData,
  exportAll,
  getLocalStorage,
  getSessionStorage,
  openChatDatabase,
  parseImport,
  saveSettings,
} from "./storage.js";

export const SHORTCUT_PALETTE = "Ctrl+K";
export const SHORTCUT_MODEL = "Ctrl+Shift+K";
export const SHORTCUT_NEW_CHAT = "Ctrl+Shift+O";
export const SHORTCUT_SIDEBAR = "Ctrl+Shift+E";
export const SHORTCUT_CONVERT = "Ctrl+Shift+M";
export const SHORTCUT_QUICK_CLEAR = "Ctrl+Shift+Delete";
export const SHORTCUT_PIN = "Ctrl+Shift+P";

function isMac() {
  try {
    const platform = navigator.userAgentData
      ? navigator.userAgentData.platform
      : navigator.platform || "";
    return /mac|iphone|ipad|ipod/i.test(platform);
  } catch (error) {
    return false;
  }
}

export function formatShortcut(shortcut, { mac = isMac() } = {}) {
  if (!shortcut) return "";
  return shortcut
    .split("+")
    .map((part) => {
      const token = part.trim();
      if (mac && token === "Ctrl") return "Cmd";
      return token;
    })
    .join("+");
}

export function matchesShortcut(event, shortcut) {
  if (!shortcut) return false;
  const parts = shortcut.split("+").map((part) => part.trim());
  const wanted = {
    ctrl: parts.includes("Ctrl"),
    shift: parts.includes("Shift"),
    alt: parts.includes("Alt"),
  };
  const name = parts[parts.length - 1].toLowerCase();
  const pressed = String(event.key || "").toLowerCase();
  if (wanted.ctrl && !(event.ctrlKey || event.metaKey)) return false;
  if (!wanted.ctrl && (event.ctrlKey || event.metaKey)) return false;
  if (wanted.shift !== Boolean(event.shiftKey)) return false;
  if (wanted.alt !== Boolean(event.altKey)) return false;
  return pressed === name;
}

function command(id) {
  return COMMANDS.find((entry) => entry.id === id);
}

function setDisplay(ctx, patch) {
  const settings = { ...ctx.settings, ...patch };
  saveSettings(ctx.area, settings);
  ctx.settings = settings;
  applyDisplay(settings);
  ctx.hooks.onSettingsChange?.(settings);
}

function setChoice(ctx, key, value) {
  const settings = { ...ctx.settings, [key]: value };
  saveSettings(ctx.area, settings);
  ctx.settings = settings;
  ctx.hooks.onSettingsChange?.(settings);
  return settings;
}

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = el("a", { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

let cachedStore = null;

async function resolveStore(ctx) {
  if (ctx.hooks.getStore) return ctx.hooks.getStore();
  if (!cachedStore) {
    cachedStore = (async () => {
      const area = createJsonArea(getLocalStorage());
      const database = await openChatDatabase();
      return createChatStore({ area, database });
    })();
  }
  return cachedStore;
}

async function exportAllChats(ctx) {
  const store = await resolveStore(ctx);
  const chats = await store.list();
  const stamp = new Date().toISOString().slice(0, 10);
  download(`switchyard-export-${stamp}.json`, exportAll({ chats, settings: ctx.settings }), "application/json");
  showToast(t("settings.data.exported", { count: chats.length }));
}

async function exportCurrentChat(ctx) {
  const chat = ctx.hooks.currentChat?.();
  if (!chat) return;
  const stamp = new Date().toISOString().slice(0, 10);
  download(`switchyard-export-${stamp}.json`, exportAll({ chats: [chat], settings: ctx.settings }), "application/json");
  showToast(t("settings.data.exported", { count: 1 }));
}

function importChats(ctx) {
  const input = el("input", { type: "file", accept: "application/json,.json", hidden: true });
  input.addEventListener("change", async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { chats } = parseImport(text);
      const store = await resolveStore(ctx);
      const count = await store.importMany(chats);
      showToast(t("settings.data.imported", { count }));
      ctx.hooks.onChatsImported?.();
    } catch (error) {
      showToast(t("settings.data.importFailed"), { kind: "warn" });
    } finally {
      input.remove();
    }
  });
  document.body.append(input);
  input.click();
}

/** Every command in the application, in registry order. */
export const COMMANDS = [
  {
    id: "palette.open",
    labelKey: "command.palette",
    keywords: ["command", "palette", "search", "quick", "actions"],
    shortcut: SHORTCUT_PALETTE,
    group: "group.help",
    visible: (ctx) => !ctx.palette.isOpen(),
    run: (ctx) => ctx.palette.open(),
  },
  {
    id: "chat.new",
    labelKey: "command.newChat",
    keywords: ["new", "chat", "start", "conversation"],
    shortcut: SHORTCUT_NEW_CHAT,
    group: "group.chat",
    run: () => window.location.assign("/app/chat?new=1"),
  },
  {
    id: "chat.open",
    labelKey: "command.openChats",
    keywords: ["chats", "list", "history", "conversations"],
    group: "group.chat",
    run: () => window.location.assign("/chats"),
  },
  {
    id: "prompts.open",
    labelKey: "command.prompts",
    keywords: ["prompt", "prompts", "library", "template", "templates", "snippet", "saved"],
    group: "group.chat",
    run: () => window.location.assign("/app/chat?prompts=1"),
  },
  {
    id: "chats.search",
    labelKey: "command.searchChats",
    keywords: ["search", "find", "messages", "all chats", "history"],
    group: "group.chat",
    run: () => window.location.assign("/app/chats?search=1"),
  },
  {
    id: "sidebar.toggle",
    labelKey: "command.sidebarToggle",
    keywords: ["sidebar", "chat list", "panel", "collapse", "expand", "hide", "show"],
    shortcut: SHORTCUT_SIDEBAR,
    group: "group.chat",
    visible: () =>
      typeof document !== "undefined" && Boolean(document.querySelector("#chat-sidebar")),
    // Reuse the toolbar buttons so collapse state, persistence and aria
    // stay owned by the sidebar module instead of being duplicated here.
    run: () => {
      if (typeof document === "undefined") return;
      const collapsed = document.body.classList.contains("sidebar-collapsed");
      const target = document.querySelector(collapsed ? "#sidebar-toggle" : "#sidebar-collapse");
      target?.click();
    },
  },
  {
    id: "chat.rename",
    labelKey: "command.renameChat",
    keywords: ["rename", "title", "chat"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.renameCurrentChat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.renameCurrentChat(),
  },
  {
    id: "chat.delete",
    labelKey: "command.deleteChat",
    keywords: ["delete", "remove", "chat", "trash"],
    group: "group.data",
    danger: true,
    visible: (ctx) => Boolean(ctx.hooks.deleteCurrentChat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    confirm: {
      titleKey: "chat.delete.title",
      messageKey: "chat.delete.message",
      paramsKey: "title",
      confirmKey: "chat.delete.confirm",
    },
    run: (ctx) => ctx.hooks.deleteCurrentChat(),
  },
  {
    id: "model.switch",
    labelKey: "command.switchModel",
    keywords: ["model", "provider", "switch", "change", "pick"],
    shortcut: SHORTCUT_MODEL,
    group: "group.model",
    visible: (ctx) => Boolean(ctx.hooks.listModels),
    run: (ctx) => ctx.palette.openModels(),
  },
  {
    id: "model.threshold",
    labelKey: "command.setThreshold",
    keywords: ["threshold", "usage", "percent", "switch", "slider", "automatic"],
    group: "group.model",
    run: (ctx) => promptThreshold(ctx.area),
  },
  {
    id: "model.threshold.50",
    labelKey: "command.thresholdAt",
    labelParams: { percent: 50 },
    keywords: ["threshold", "50", "usage", "switch"],
    group: "group.model",
    run: (ctx) => {
      setThreshold(ctx.area, 50);
      showToast(t("autoSwitch.set", { percent: 50 }));
    },
  },
  {
    id: "model.threshold.75",
    labelKey: "command.thresholdAt",
    labelParams: { percent: 75 },
    keywords: ["threshold", "75", "usage", "switch"],
    group: "group.model",
    run: (ctx) => {
      setThreshold(ctx.area, 75);
      showToast(t("autoSwitch.set", { percent: 75 }));
    },
  },
  {
    id: "model.threshold.90",
    labelKey: "command.thresholdAt",
    labelParams: { percent: 90 },
    keywords: ["threshold", "90", "usage", "switch"],
    group: "group.model",
    run: (ctx) => {
      setThreshold(ctx.area, 90);
      showToast(t("autoSwitch.set", { percent: 90 }));
    },
  },
  {
    id: "model.threshold.100",
    labelKey: "command.thresholdAt",
    labelParams: { percent: 100 },
    keywords: ["threshold", "100", "usage", "switch", "off"],
    group: "group.model",
    run: (ctx) => {
      setThreshold(ctx.area, 100);
      showToast(t("autoSwitch.set", { percent: 100 }));
    },
  },
  {
    id: "model.resumeAutomatic",
    labelKey: "command.resumeAutomatic",
    keywords: ["manual", "automatic", "resume", "switch", "threshold"],
    group: "group.model",
    visible: (ctx) => Boolean(ctx.hooks.resumeAutomatic),
    run: (ctx) => ctx.hooks.resumeAutomatic(),
  },
  {
    id: "image.mode",
    labelKey: "command.imageMode",
    keywords: ["image", "picture", "generate", "mode", "create"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.setImageMode),
    run: (ctx) => ctx.hooks.setImageMode("image"),
  },
  {
    id: "image.textMode",
    labelKey: "command.textMode",
    keywords: ["text", "chat", "mode", "switch"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.setImageMode),
    run: (ctx) => ctx.hooks.setImageMode("text"),
  },
  {
    id: "images.open",
    labelKey: "command.openImages",
    keywords: ["images", "gallery", "generated", "pictures"],
    group: "group.navigate",
    run: () => window.location.assign("/images"),
  },
  {
    id: "model.retry",
    labelKey: "command.retryOther",
    keywords: ["retry", "again", "reply", "answer", "model", "switch"],
    group: "group.model",
    visible: (ctx) => Boolean(ctx.hooks.retryLastReply),
    enabled: (ctx) =>
      ctx.hooks.canRetry && ctx.hooks.canRetry() ? true : "palette.disabled.chat",
    run: (ctx) => ctx.hooks.retryLastReply(),
  },
  {
    id: "draft.convert",
    labelKey: "command.convert",
    keywords: ["convert", "master", "prompt", "rewrite", "draft", "enhance"],
    shortcut: SHORTCUT_CONVERT,
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.convert),
    enabled: (ctx) => {
      if (!ctx.hooks.canConvert || !ctx.hooks.canConvert()) {
        return ctx.hooks.hasKey && !ctx.hooks.hasKey()
          ? "palette.disabled.key"
          : "palette.disabled.draft";
      }
      return true;
    },
    run: (ctx) => ctx.hooks.convert(),
  },
  {
    id: "draft.undo",
    labelKey: "command.undoConvert",
    keywords: ["undo", "restore", "draft", "conversion", "prompt"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.undoConvert),
    enabled: (ctx) => (ctx.hooks.canUndo && ctx.hooks.canUndo() ? true : "palette.disabled.draft"),
    run: (ctx) => ctx.hooks.undoConvert(),
  },
  {
    id: "chat.stop",
    labelKey: "command.stop",
    keywords: ["stop", "cancel", "answer", "stream"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.stopGenerating),
    enabled: (ctx) =>
      ctx.hooks.isStreaming && ctx.hooks.isStreaming() ? true : "palette.disabled.streaming",
    run: (ctx) => ctx.hooks.stopGenerating(),
  },
  {
    id: "chat.autoSwitch",
    labelKey: "command.autoSwitch",
    keywords: ["automatic", "switching", "failover", "toggle"],
    group: "group.model",
    run: (ctx) => {
      const settings = setChoice(ctx, "autoSwitch", !ctx.settings.autoSwitch);
      showToast(t(settings.autoSwitch ? "chat.toast.autoOn" : "chat.toast.autoOff"));
    },
  },
  {
    id: "settings.open",
    labelKey: "command.openSettings",
    keywords: ["settings", "preferences", "options"],
    group: "group.navigate",
    run: () => window.location.assign("/settings"),
  },
  {
    id: "settings.keys",
    labelKey: "command.settingsKeys",
    keywords: ["settings", "keys", "api", "providers", "tokens"],
    group: "group.navigate",
    run: () => window.location.assign("/settings#api-keys"),
  },
  {
    id: "settings.fallback",
    labelKey: "command.settingsFallback",
    keywords: ["settings", "fallback", "order", "switching"],
    group: "group.navigate",
    run: () => window.location.assign("/settings#fallback-order"),
  },
  {
    id: "settings.model",
    labelKey: "command.settingsModel",
    keywords: ["settings", "model", "temperature", "tokens", "system"],
    group: "group.navigate",
    run: () => window.location.assign("/settings#model-options"),
  },
  {
    id: "settings.appearance",
    labelKey: "command.settingsAppearance",
    keywords: ["settings", "appearance", "theme", "font", "display", "language"],
    group: "group.navigate",
    run: () => window.location.assign("/settings#appearance"),
  },
  {
    id: "settings.data",
    labelKey: "command.settingsData",
    keywords: ["settings", "data", "privacy", "storage", "keys"],
    group: "group.navigate",
    run: () => window.location.assign("/settings#data-privacy"),
  },
  {
    id: "theme.light",
    labelKey: "command.themeLight",
    keywords: ["theme", "light", "day", "appearance"],
    group: "group.appearance",
    run: (ctx) => {
      setTheme("light");
      setChoice(ctx, "theme", "light");
    },
  },
  {
    id: "theme.dark",
    labelKey: "command.themeDark",
    keywords: ["theme", "dark", "night", "appearance"],
    group: "group.appearance",
    run: (ctx) => {
      setTheme("dark");
      setChoice(ctx, "theme", "dark");
    },
  },
  {
    id: "theme.system",
    labelKey: "command.themeSystem",
    keywords: ["theme", "system", "automatic", "appearance"],
    group: "group.appearance",
    run: (ctx) => {
      setTheme("system");
      setChoice(ctx, "theme", "system");
    },
  },
  {
    id: "theme.toggle",
    labelKey: "command.themeToggle",
    keywords: ["theme", "toggle", "dark", "light", "appearance", "mode"],
    group: "group.appearance",
    // Same flip as the header button: the resolved theme decides, so a
    // system-resolved dark page goes light and vice versa.
    run: (ctx) => {
      const next = resolveTheme(getThemeChoice()) === "dark" ? "light" : "dark";
      setTheme(next);
      setChoice(ctx, "theme", next);
    },
  },
  ...FONT_SIZES.map((step) => ({
    id: `display.font.${step}`,
    labelKey: "command.fontStep",
    labelParams: { step: `settings.display.font.${step}` },
    keywords: ["font", "size", "text", "display", step],
    group: "group.appearance",
    run: (ctx) => {
      setDisplay(ctx, { fontSize: step });
      applyDisplay({ ...ctx.settings, fontSize: step });
    },
  })),
  ...CHAT_WIDTHS.map((step) => ({
    id: `display.width.${step}`,
    labelKey: "command.widthStep",
    labelParams: { step: `settings.display.width.${step}` },
    keywords: ["width", "chat", "column", "display", step],
    group: "group.appearance",
    run: (ctx) => {
      setDisplay(ctx, { chatWidth: step });
    },
  })),
  {
    id: "display.compact",
    labelKey: "command.compact",
    keywords: ["compact", "dense", "spacing", "display"],
    group: "group.appearance",
    run: (ctx) => {
      setDisplay(ctx, { compact: !normalizeDisplay(ctx.settings).compact });
    },
  },
  ...LANGUAGES.map((language) => ({
    id: `language.${language.code}`,
    labelKey: "command.language",
    labelParams: { language: language.nativeName },
    keywords: ["language", "locale", "translation", language.name, language.code],
    group: "group.appearance",
    run: (ctx) => {
      setChoice(ctx, "language", language.code);
      setLanguage(language.code, { area: ctx.area });
    },
  })),
  {
    id: "language.auto",
    labelKey: "command.language",
    labelParams: { language: "settings.language.auto" },
    keywords: ["language", "automatic", "browser", "locale"],
    group: "group.appearance",
    run: (ctx) => {
      setChoice(ctx, "language", LANGUAGE_CHOICE_AUTO);
      setLanguage(LANGUAGE_CHOICE_AUTO, { area: ctx.area });
    },
  },
  {
    id: "data.exportChat",
    labelKey: "command.exportChat",
    keywords: ["export", "download", "json", "chat"],
    group: "group.data",
    visible: (ctx) => Boolean(ctx.hooks.currentChat) || Boolean(ctx.hooks.hasChat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => exportCurrentChat(ctx),
  },
  {
    id: "data.exportAll",
    labelKey: "command.exportAll",
    keywords: ["export", "download", "json", "all", "backup"],
    group: "group.data",
    run: (ctx) => exportAllChats(ctx),
  },
  {
    id: "data.import",
    labelKey: "command.import",
    keywords: ["import", "upload", "json", "restore", "backup"],
    group: "group.data",
    run: (ctx) => importChats(ctx),
  },
  {
    id: "data.deleteAll",
    labelKey: "command.deleteAll",
    keywords: ["delete", "everything", "erase", "clear", "privacy", "data"],
    group: "group.data",
    danger: true,
    confirm: {
      titleKey: "settings.data.deleteConfirmTitle",
      messageKey: "settings.data.deleteConfirmMessage",
      confirmKey: "settings.data.deleteConfirm",
    },
    run: async (ctx) => {
      const sessionArea = createJsonArea(getSessionStorage());
      await deleteAllData({ local: ctx.area, session: sessionArea, database: null });
      showToast(t("settings.data.deleteDone"));
      window.setTimeout(() => window.location.assign("/"), 600);
    },
  },
  {
    id: "nav.help",
    labelKey: "command.help",
    keywords: ["help", "documentation", "support", "keys"],
    group: "group.navigate",
    run: () => window.location.assign("/help"),
  },
  {
    id: "nav.how",
    labelKey: "command.how",
    keywords: ["how", "works", "architecture", "switching"],
    group: "group.navigate",
    run: () => window.location.assign("/how-it-works"),
  },
  {
    id: "nav.privacy",
    labelKey: "command.privacy",
    keywords: ["privacy", "policy", "data", "legal"],
    group: "group.navigate",
    run: () => window.location.assign("/privacy"),
  },
  {
    id: "nav.terms",
    labelKey: "command.terms",
    keywords: ["terms", "legal", "conditions"],
    group: "group.navigate",
    run: () => window.location.assign("/terms"),
  },
  {
    id: "walkthrough.restart",
    labelKey: "command.walkthrough",
    keywords: ["walkthrough", "tour", "setup", "first", "run", "help"],
    group: "group.help",
    visible: (ctx) => Boolean(ctx.hooks.startWalkthrough),
    run: (ctx) => ctx.hooks.startWalkthrough(),
  },
  {
    id: "shortcuts.show",
    labelKey: "command.shortcuts",
    keywords: ["shortcuts", "keyboard", "keys", "help"],
    group: "group.help",
    run: (ctx) => ctx.palette.showShortcuts(),
  },
  {
    id: "theme.contrast",
    labelKey: "command.themeContrast",
    keywords: ["theme", "contrast", "high", "accessibility", "appearance"],
    group: "group.appearance",
    run: (ctx) => {
      setTheme("contrast");
      setChoice(ctx, "theme", "contrast");
    },
  },
  ...ACCENTS.map((accent) => ({
    id: `accent.${accent.id}`,
    labelKey: "command.accent",
    labelParams: { accent: accent.nameKey },
    keywords: ["accent", "colour", "color", "appearance", accent.id],
    group: "group.appearance",
    run: (ctx) => {
      setChoice(ctx, "accent", accent.id);
      applyAccent(accent.id);
    },
  })),
  {
    id: "appearance.dyslexiaFont",
    labelKey: "command.dyslexiaFont",
    keywords: ["font", "dyslexia", "readable", "accessibility", "appearance"],
    group: "group.appearance",
    run: (ctx) => {
      const settings = setChoice(ctx, "dyslexiaFont", !ctx.settings.dyslexiaFont);
      applyDyslexiaFont(settings.dyslexiaFont);
      showToast(t(settings.dyslexiaFont ? "settings.appearance.fontOn" : "settings.appearance.fontOff"));
    },
  },
  {
    id: "appearance.tabTitle",
    labelKey: "command.tabTitle",
    keywords: ["tab", "title", "status", "background", "notification"],
    group: "group.appearance",
    run: (ctx) => {
      const settings = setChoice(ctx, "tabTitleStatus", !ctx.settings.tabTitleStatus);
      showToast(t(settings.tabTitleStatus ? "settings.tab.on" : "settings.tab.off"));
    },
  },
  {
    id: "privacy.quickClear",
    labelKey: "command.quickClear",
    keywords: ["hide", "screen", "panic", "privacy", "clear", "lock"],
    shortcut: SHORTCUT_QUICK_CLEAR,
    group: "group.data",
    visible: (ctx) => Boolean(ctx.hooks.quickClear),
    run: (ctx) => ctx.hooks.quickClear(),
  },
  {
    id: "privacy.lockNow",
    labelKey: "command.lockNow",
    keywords: ["lock", "keys", "passphrase", "privacy", "memory"],
    group: "group.data",
    visible: (ctx) => Boolean(ctx.hooks.lockNow),
    run: (ctx) => ctx.hooks.lockNow(),
  },
  {
    id: "chat.print",
    labelKey: "command.print",
    keywords: ["print", "pdf", "paper", "export", "chat"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.printChat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.printChat(),
  },
  {
    id: "chat.pin",
    labelKey: "command.pinChat",
    keywords: ["pin", "unpin", "keep", "top", "chat"],
    shortcut: SHORTCUT_PIN,
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.pinCurrentChat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.pinCurrentChat(),
  },
  {
    id: "chat.quote",
    labelKey: "command.quoteSelection",
    keywords: ["quote", "selection", "reply", "insert", "message"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.quoteSelection),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.quoteSelection(),
  },
  {
    id: "chat.clear",
    labelKey: "command.clearChat",
    keywords: ["clear", "hide", "screen", "privacy", "start", "over"],
    group: "group.data",
    visible: (ctx) => Boolean(ctx.hooks.quickClear),
    run: (ctx) => ctx.hooks.quickClear(),
  },
  {
    id: "data.exportHtml",
    labelKey: "command.exportHtml",
    keywords: ["export", "html", "file", "chat", "download"],
    group: "group.data",
    visible: (ctx) => Boolean(ctx.hooks.exportFormat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.exportFormat("html"),
  },
  {
    id: "data.exportText",
    labelKey: "command.exportText",
    keywords: ["export", "text", "plain", "txt", "chat", "download"],
    group: "group.data",
    visible: (ctx) => Boolean(ctx.hooks.exportFormat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.exportFormat("text"),
  },
  {
    id: "data.exportPdf",
    labelKey: "command.exportPdf",
    keywords: ["export", "pdf", "print", "paper", "chat"],
    group: "group.data",
    visible: (ctx) => Boolean(ctx.hooks.exportFormat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.exportFormat("pdf"),
  },
  {
    id: "keys.recheck",
    labelKey: "command.recheckKeys",
    keywords: ["keys", "check", "test", "providers", "all"],
    group: "group.data",
    run: () => window.location.assign("/settings#api-keys"),
  },
  {
    id: "hints.reset",
    labelKey: "command.resetHints",
    keywords: ["hints", "tips", "reset", "help", "onboarding"],
    group: "group.help",
    run: () => window.location.assign("/settings#appearance"),
  },
  {
    id: "chat.find",
    labelKey: "command.find",
    keywords: ["find", "search", "message", "jump", "chat"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.findInChat),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.findInChat(),
  },
  {
    id: "chat.settings",
    labelKey: "command.chatSettings",
    keywords: ["chat", "settings", "system", "prompt", "preset", "model"],
    group: "group.chat",
    visible: (ctx) => Boolean(ctx.hooks.chatSettings),
    enabled: (ctx) => (ctx.hooks.hasChat && ctx.hooks.hasChat() ? true : "palette.disabled.chat"),
    run: (ctx) => ctx.hooks.chatSettings(),
  },
  {
    id: "help.diagnostics",
    labelKey: "command.diagnostics",
    keywords: ["diagnostics", "report", "support", "copy", "help", "errors"],
    group: "group.help",
    run: () => {
      const button = document.getElementById("copy-diagnostics");
      if (button) button.click();
      else window.location.assign("/help#diagnostics");
    },
  },
  {
    id: "nav.whatsNew",
    labelKey: "command.whatsNew",
    keywords: ["whats", "new", "changelog", "release", "version"],
    group: "group.navigate",
    run: () => window.location.assign("/whats-new"),
  },
  {
    id: "nav.trash",
    labelKey: "command.trash",
    keywords: ["trash", "deleted", "restore", "recently", "bin"],
    group: "group.data",
    run: () => window.location.assign("/chats#trash"),
  },
  {
    id: "settings.shortcuts",
    labelKey: "command.shortcutSettings",
    keywords: ["shortcuts", "remap", "keyboard", "settings"],
    group: "group.navigate",
    run: () => window.location.assign("/settings#shortcuts"),
  },
  {
    id: "pwa.install",
    labelKey: "command.install",
    keywords: ["install", "app", "pwa", "offline", "home", "screen"],
    group: "group.help",
    visible: (ctx) => Boolean(ctx.hooks.canInstall && ctx.hooks.canInstall()),
    run: (ctx) => ctx.hooks.installApp && ctx.hooks.installApp(),
  },
];

/** Resolve a command's visible label in the active language. */
export function commandLabel(entry) {
  const params = {};
  if (entry.labelParams) {
    for (const [name, source] of Object.entries(entry.labelParams)) {
      // Keys use dots; values such as a language's native name are literal.
      params[name] = String(source).includes(".") ? t(source) : String(source);
    }
  }
  return t(entry.labelKey, params);
}

/** The items the palette renders, with translated labels and reasons. */
export function buildCommandItems(ctx) {
  const items = [];
  for (const entry of applyOverrides(COMMANDS, ctx.settings && ctx.settings.shortcuts)) {
    if (entry.visible && !entry.visible(ctx)) continue;
    const state = entry.enabled ? entry.enabled(ctx) : true;
    const enabled = state === true;
    items.push({
      id: entry.id,
      label: commandLabel(entry),
      keywords: [entry.id, ...(entry.keywords || [])].join(" "),
      group: entry.group,
      groupLabel: t(entry.group),
      shortcut: entry.shortcut ? formatShortcut(entry.shortcut) : "",
      enabled,
      reason: enabled ? "" : t(String(state)),
      danger: Boolean(entry.danger),
    });
  }
  return items;
}

export function getCommand(id) {
  return command(id) || null;
}

export function confirmTextFor(entry, params = {}) {
  if (!entry.confirm) return null;
  const extra = {};
  if (entry.confirm.paramsKey && params[entry.confirm.paramsKey] !== undefined) {
    extra[entry.confirm.paramsKey] = params[entry.confirm.paramsKey];
  }
  return {
    title: t(entry.confirm.titleKey, extra),
    message: t(entry.confirm.messageKey, extra),
    confirmLabel: t(entry.confirm.confirmKey, extra),
  };
}

/** Commands that carry a keyboard shortcut, for the Help page and the dialog. */
export function shortcutCommands(settings = null) {
  return applyOverrides(COMMANDS, settings && settings.shortcuts)
    .filter((entry) => entry.shortcut)
    .map((entry) => ({
    id: entry.id,
    label: commandLabel(entry),
    shortcut: formatShortcut(entry.shortcut),
  }));
}

export function resetDisplaySettings(ctx) {
  const values = resetDisplay();
  const settings = { ...ctx.settings, ...values };
  saveSettings(ctx.area, settings);
  ctx.settings = settings;
  return settings;
}
