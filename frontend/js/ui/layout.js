/**
 * Shared page bootstrap: header, mobile drawer, footer, language, display
 * settings, the command palette, the global shortcuts and the walkthrough.
 *
 * Every page calls initLayout once. The header holds the desktop navigation.
 * Below 861px the navigation is hidden by CSS and the menu button opens a
 * drawer with the same links and the theme toggle.
 */
import { APP_CONFIG } from "../config.js";
import { getThemeChoice, initTheme, onThemeChange, resolveTheme, setTheme } from "../theme.js";
import { initLanguage, onLanguageChange, t, translateDocument } from "../i18n.js";
import { applyDisplay } from "../display.js";
import { syncMeta } from "../meta.js";
import { setupCommandCenter } from "../palette.js";
import { openWalkthrough, shouldShowWalkthrough } from "../walkthrough.js";
import { APP_VERSION } from "../version.js";
import { applyAccent, applyDyslexiaFont } from "../appearance.js";
import { mountThresholdControl } from "../auto-switch-threshold.js";
import {
  createJsonArea,
  createKeyVault,
  getLocalStorage,
  getSessionStorage,
  loadSettings,
  saveSettings,
} from "../storage.js";
import { clear, el, qs } from "./dom.js";
import { icon } from "./icons.js";
import { showToast } from "./toast.js";

export const NAV_ITEMS = Object.freeze([
  { href: "/app", labelKey: "app.nav.dashboard", match: ["/app", "/app.html"] },
  { href: "/app/chat", labelKey: "nav.chat", match: ["/app/chat", "/index.html"] },
  { href: "/app/chats", labelKey: "nav.chats", match: ["/app/chats", "/chats"] },
  { href: "/app/studio", labelKey: "nav.images", match: ["/app/studio", "/images"] },
  { href: "/app/settings/general", labelKey: "nav.settings", match: ["/app/settings", "/settings"] },
  { href: "/how-it-works", labelKey: "nav.how", match: ["/how-it-works", "/how-it-works.html"] },
  { href: "/help", labelKey: "nav.help", match: ["/help", "/help.html"] },
]);

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
const DESKTOP = "(min-width: 861px)";

function isCurrentPath(item) {
  return item.match.includes(window.location.pathname);
}

function themeAction() {
  const resolved = resolveTheme(getThemeChoice());
  return resolved === "dark"
    ? { iconName: "sun", label: t("header.theme.toLight") }
    : { iconName: "moon", label: t("header.theme.toDark") };
}

function toggleTheme(area) {
  const resolved = resolveTheme(getThemeChoice());
  const next = resolved === "dark" ? "light" : "dark";
  setTheme(next);
  /*
   * Keep the stored settings copy in step with the theme key. Pages and tabs
   * read one or the other, so a stale copy would bring the old theme back.
   */
  const settings = loadSettings(area);
  if (settings.theme !== next) saveSettings(area, { ...settings, theme: next });
}

function buildNavLink(item, className) {
  return el(
    "a",
    {
      class: className,
      href: item.href,
      "aria-current": isCurrentPath(item) ? "page" : null,
    },
    [t(item.labelKey)]
  );
}

function buildHeader(onCommands, area, onQuickClear) {
  const themeButton = el("button", {
    class: "icon-btn theme-toggle",
    type: "button",
    id: "theme-toggle",
  });

  const commandButton = el(
    "button",
    {
      class: "command-button",
      type: "button",
      id: "command-button",
      "aria-label": t("header.commands"),
      "aria-keyshortcuts": "Control+K",
      title: t("header.commands.title"),
    },
    [
      icon("search", { size: 15 }),
      el("span", { class: "command-button-label", text: t("header.commands") }),
      el("kbd", { class: "command-button-kbd", text: "Ctrl+K", "aria-hidden": "true" }),
    ]
  );
  commandButton.addEventListener("click", () => onCommands());

  const menuButton = el("button", {
    class: "icon-btn nav-toggle",
    type: "button",
    id: "nav-toggle",
    "aria-expanded": "false",
    "aria-controls": "nav-drawer",
    "aria-label": t("header.menu.open"),
    title: t("header.menu.title"),
  });
  menuButton.append(icon("menu", { size: 18 }));

  const quickButton = onQuickClear
    ? el(
        "button",
        {
          class: "icon-btn quick-clear-button",
          type: "button",
          id: "quick-clear-button",
          "aria-label": t("header.quickClear"),
          title: t("header.quickClearTitle"),
          "aria-keyshortcuts": "Control+Shift+Delete",
        },
        [icon("shield", { size: 16 })]
      )
    : null;
  if (quickButton) quickButton.addEventListener("click", () => onQuickClear());

  const nav = el(
    "nav",
    { class: "primary-nav", id: "primary-nav", "aria-label": t("nav.main") },
    NAV_ITEMS.map((item) => buildNavLink(item, "nav-link"))
  );

  const drawer = el("div", { class: "nav-drawer", id: "nav-drawer", hidden: true });
  const drawerThemeButton = el("button", {
    class: "drawer-theme",
    type: "button",
    id: "drawer-theme",
    "aria-controls": "theme-toggle",
  });
  const drawerCommandButton = el(
    "button",
    {
      class: "drawer-theme",
      type: "button",
      "aria-label": t("header.commands"),
    },
    [icon("search", { size: 16 }), el("span", { text: t("header.commands") })]
  );
  drawerCommandButton.addEventListener("click", () => {
    closeDrawer();
    onCommands();
  });
  const closeButton = el("button", {
    class: "icon-btn",
    type: "button",
    "aria-label": t("header.menu.close"),
    title: t("header.menu.close"),
  });
  closeButton.append(icon("close", { size: 18 }));

  const panel = el(
    "div",
    {
      class: "nav-drawer-panel",
      id: "nav-drawer-panel",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": t("header.drawer.title"),
    },
    [
      el("div", { class: "nav-drawer-head" }, [
        el("span", { class: "nav-drawer-title", text: t("header.drawer.title") }),
        closeButton,
      ]),
      el(
        "nav",
        { class: "drawer-nav", "aria-label": t("header.drawer.title") },
        NAV_ITEMS.map((item) => buildNavLink(item, "drawer-link"))
      ),
      el("div", { class: "nav-drawer-foot" }, [drawerCommandButton, drawerThemeButton]),
    ]
  );
  drawer.append(el("div", { class: "nav-drawer-scrim" }), panel);

  const paintThemeControls = () => {
    const action = themeAction();
    clear(themeButton);
    themeButton.append(icon(action.iconName, { size: 16 }));
    themeButton.setAttribute("aria-label", action.label);
    themeButton.title = action.label;
    clear(drawerThemeButton);
    drawerThemeButton.append(icon(action.iconName, { size: 16 }), el("span", { text: action.label }));
    drawerThemeButton.setAttribute("aria-label", action.label);
  };
  paintThemeControls();
  themeButton.addEventListener("click", () => {
    toggleTheme(area);
    paintThemeControls();
  });
  drawerThemeButton.addEventListener("click", () => {
    toggleTheme(area);
    paintThemeControls();
    closeDrawer();
  });
  onThemeChange(() => paintThemeControls());

  let isOpen = false;

  const onKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeDrawer({ restoreFocus: true });
      return;
    }
    if (event.key !== "Tab") return;
    const items = Array.from(panel.querySelectorAll(FOCUSABLE));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  function openDrawer() {
    if (isOpen) return;
    isOpen = true;
    drawer.hidden = false;
    document.body.classList.add("drawer-open");
    menuButton.setAttribute("aria-expanded", "true");
    menuButton.setAttribute("aria-label", t("header.menu.close"));
    clear(menuButton);
    menuButton.append(icon("close", { size: 18 }));
    /* Force a layout read so the closed position is committed, then animate in.
       A requestAnimationFrame callback is throttled in background tabs, which
       would leave the panel off screen, so it is not used here. */
    void drawer.offsetHeight;
    drawer.classList.add("is-open");
    document.addEventListener("keydown", onKeydown);
    window.setTimeout(() => {
      const first = panel.querySelector(FOCUSABLE);
      if (first && isOpen) first.focus();
    }, 40);
  }

  function closeDrawer({ restoreFocus = false } = {}) {
    if (!isOpen) return;
    isOpen = false;
    drawer.classList.remove("is-open");
    document.body.classList.remove("drawer-open");
    menuButton.setAttribute("aria-expanded", "false");
    menuButton.setAttribute("aria-label", t("header.menu.open"));
    clear(menuButton);
    menuButton.append(icon("menu", { size: 18 }));
    document.removeEventListener("keydown", onKeydown);
    window.setTimeout(() => {
      if (!isOpen) drawer.hidden = true;
    }, 170);
    if (restoreFocus) menuButton.focus();
  }

  menuButton.addEventListener("click", () => (isOpen ? closeDrawer({ restoreFocus: true }) : openDrawer()));
  closeButton.addEventListener("click", () => closeDrawer({ restoreFocus: true }));
  drawer.querySelector(".nav-drawer-scrim").addEventListener("click", () => closeDrawer());
  panel.querySelectorAll(".drawer-link").forEach((link) => {
    link.addEventListener("click", () => closeDrawer());
  });

  try {
    const desktop = window.matchMedia(DESKTOP);
    const remove = () => {
      if (desktop.matches) closeDrawer();
    };
    if (desktop.addEventListener) desktop.addEventListener("change", remove);
    else if (desktop.addListener) desktop.addListener(remove);
  } catch (error) {
    /* no media query support, the drawer still closes on Escape */
  }

  const brand = el("a", { class: "brand", href: "/app" }, [
    el("img", {
      class: "brand-logo",
      src: "/assets/logo.svg",
      alt: "",
      width: 22,
      height: 22,
      decoding: "async",
    }),
    el("span", { class: "brand-name", text: APP_CONFIG.appName }),
  ]);

  const thresholdSlot = el("div", { class: "auto-switch-slot", id: "auto-switch-slot" });

  return {
    inner: el("div", { class: "header-inner" }, [
      brand,
      nav,
      el("div", { class: "header-actions" }, [
        quickButton,
        commandButton,
        thresholdSlot,
        themeButton,
        menuButton,
      ].filter(Boolean)),
    ]),
    drawer,
  };
}

function buildFooter() {
  const links = [
    el("a", { class: "footer-link", href: "/whats-new", text: t("footer.whatsNew") }),
    el("a", { class: "footer-link", href: "/privacy", text: t("footer.privacy") }),
    el("a", { class: "footer-link", href: "/terms", text: t("footer.terms") }),
    el("a", { class: "footer-link", href: "/help", text: t("footer.help") }),
  ];
  if (APP_CONFIG.repoUrl) {
    links.push(
      el("a", {
        class: "footer-link",
        href: APP_CONFIG.repoUrl,
        text: t("footer.source"),
        rel: "noopener noreferrer",
        target: "_blank",
      })
    );
  }
  const note = el("p", { class: "footer-note" }, [
    icon("shield", { size: 14 }),
    el("span", { text: t("footer.note") }),
  ]);
  return el("div", { class: "footer-inner" }, [
    note,
    el("div", { class: "footer-right" }, [
      el("nav", { class: "footer-links", "aria-label": t("footer.label") }, links),
      el("p", {
        class: "footer-copy",
        text: `${t("footer.copy", { year: String(new Date().getFullYear()) })} ${t("footer.version", { version: APP_VERSION })}`,
      }),
    ]),
  ]);
}

let started = false;
let currentCenter = null;
let installPrompt = null;
let serviceWorkerStarted = false;

function setupServiceWorker() {
  if (serviceWorkerStarted) return;
  serviceWorkerStarted = true;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker
    .register("/sw.js", { type: "module", scope: "/" })
    .then((registration) => {
      const notify = () => {
        showToast(t("pwa.update"), {
          kind: "info",
          timeout: 0,
          action: {
            label: t("pwa.reload"),
            onSelect: () => window.location.reload(),
          },
        });
      };
      if (registration.waiting) notify();
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) notify();
        });
      });
    })
    .catch(() => {
      /* an insecure context or a refused worker does not affect the app */
    });
}

/**
 * Start the shared chrome. Pass page specific command hooks to make extra
 * commands available; pass autoWalkthrough to offer the first run panel.
 */
export function initLayout({ area = createJsonArea(getLocalStorage()), hooks = {}, autoWalkthrough = false } = {}) {
  initTheme();
  initLanguage({ area });
  const initialSettings = loadSettings(area);
  applyDisplay(initialSettings);
  applyAccent(initialSettings.accent);
  applyDyslexiaFont(initialSettings.dyslexiaFont);

  const pageHooks = {
    ...hooks,
    startWalkthrough: () => openWalkthrough({ area }),
    canInstall: () => Boolean(installPrompt),
    installApp: async () => {
      if (!installPrompt) return;
      const prompt = installPrompt;
      installPrompt = null;
      prompt.prompt();
      await prompt.userChoice;
      showToast(t("pwa.installDone"));
    },
  };

  if (started) return currentCenter;

  const center = setupCommandCenter({ area, hooks: pageHooks });
  currentCenter = center;
  /* Pages and the composer slash list run commands through this handle. */
  window.__switchyardCenter = center;
  setupServiceWorker();
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
    center.refresh();
  });

  const renderChrome = () => {
    translateDocument();
    const header = qs("#site-header");
    if (header) {
      const { inner, drawer } = buildHeader(() => center.open(), area, hooks.quickClear);
      clear(header);
      header.append(inner);
      mountThresholdControl({ host: qs("#auto-switch-slot", header), area, documentRef: document });
      const existing = qs("#nav-drawer");
      if (existing) existing.remove();
      document.body.append(drawer);
    }
    const footer = qs("#site-footer");
    if (footer) {
      clear(footer);
      footer.append(buildFooter());
    }
    syncMeta();
  };

  renderChrome();
  started = true;

  onLanguageChange(() => {
    renderChrome();
    center.refresh();
  });

  if (autoWalkthrough) {
    shouldShowWalkthrough({ area, vault: createKeyVault({ local: area, session: createJsonArea(getSessionStorage()), mode: loadSettings(area).keyStorageMode }) })
      .then((show) => {
        if (show) openWalkthrough({ area });
      })
      .catch(() => {});
  }

  return center;
}

export function restartChrome() {
  started = false;
  currentCenter = null;
}
