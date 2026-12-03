/**
 * Resizable and collapsible chat list.
 *
 * The handle is a real separator with aria values. Arrow keys step it by the
 * same amount as a drag, Home/End jump to the bounds. Width and collapsed
 * state are saved in settings, so the choice survives a reload. Below the
 * desktop breakpoint the same aside is an overlay panel, and the resize
 * handle is hidden.
 *
 * The toolbar toggle (#sidebar-toggle) is the way back in once the list is
 * collapsed: on desktop it expands the list, and on the overlay breakpoint
 * it opens the panel. Its aria-expanded always reflects whether the list is
 * actually visible. This module owns that button; no other code toggles it.
 */
import { el, qs } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { t } from "./i18n.js";
import {
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  clampSidebarWidth,
  normalizeSidebar,
  separatorValues,
  stepSidebarWidth,
  widthFromPointer,
} from "./sidebar.js";

const OVERLAY_QUERY = "(max-width: 960px)";

export function setupSidebar({ getSettings, update, onToggle } = {}) {
  const layout = qs(".chat-layout");
  const aside = qs("#chat-sidebar");
  if (!layout || !aside) return null;
  const settings = getSettings ? getSettings() : {};
  // Settings store these under sidebarWidth/sidebarCollapsed; normalizeSidebar
  // takes the short names, so map them here or every reload resets to default.
  let { width, collapsed } = normalizeSidebar({
    width: settings.sidebarWidth,
    collapsed: settings.sidebarCollapsed,
  });

  const overlayMedia =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(OVERLAY_QUERY)
      : null;
  const isOverlay = () => Boolean(overlayMedia && overlayMedia.matches);

  const handle = el("div", {
    class: "sidebar-resizer",
    id: "sidebar-resizer",
    role: "separator",
    "aria-orientation": "vertical",
    "aria-label": t("sidebar.resize"),
    "aria-valuemin": String(separatorValues(width).min),
    "aria-valuemax": String(separatorValues(width).max),
    tabindex: "0",
  });
  handle.append(el("span", { class: "sidebar-resizer-grip", "aria-hidden": "true" }));
  const bounds = separatorValues(width);

  const collapseButton = el(
    "button",
    {
      class: "icon-btn icon-btn-sm sidebar-collapse",
      type: "button",
      id: "sidebar-collapse",
      "aria-controls": "chat-sidebar",
      "aria-expanded": "true",
      "aria-label": t("sidebar.collapse"),
      title: t("sidebar.collapse"),
    },
    [icon("menu", { size: 14 })]
  );

  const head = qs(".sidebar-head", aside);
  if (head) head.append(collapseButton);
  aside.after(handle);

  const toggle = qs("#sidebar-toggle");

  const syncToggle = () => {
    if (!toggle) return;
    const visible = isOverlay()
      ? document.body.classList.contains("sidebar-open") && !collapsed
      : !collapsed;
    toggle.setAttribute("aria-expanded", String(visible));
  };

  const apply = (persist = true) => {
    document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
    document.body.classList.toggle("sidebar-collapsed", collapsed);
    if (collapsed) document.body.classList.remove("sidebar-open");
    handle.setAttribute("aria-valuenow", String(separatorValues(width).now));
    handle.setAttribute("aria-valuetext", `${width}px`);
    handle.tabIndex = collapsed ? -1 : 0;
    collapseButton.setAttribute("aria-expanded", String(!collapsed));
    collapseButton.setAttribute(
      "aria-label",
      t(collapsed ? "sidebar.expand" : "sidebar.collapse")
    );
    collapseButton.title = collapseButton.getAttribute("aria-label");
    syncToggle();
    if (persist && update) update({ sidebarWidth: width, sidebarCollapsed: collapsed });
  };

  collapseButton.addEventListener("click", () => {
    collapsed = !collapsed;
    apply();
    if (onToggle) onToggle(collapsed);
  });

  if (toggle) {
    toggle.addEventListener("click", () => {
      if (collapsed) {
        collapsed = false;
        if (isOverlay()) document.body.classList.add("sidebar-open");
        apply();
        if (onToggle) onToggle(false);
        return;
      }
      document.body.classList.toggle("sidebar-open");
      syncToggle();
    });
  }

  if (overlayMedia && typeof overlayMedia.addEventListener === "function") {
    overlayMedia.addEventListener("change", syncToggle);
  }

  handle.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      width = stepSidebarWidth(width, event.key === "ArrowRight" ? 1 : -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      width = clampSidebarWidth(SIDEBAR_MIN);
    } else if (event.key === "End") {
      event.preventDefault();
      width = clampSidebarWidth(SIDEBAR_MAX);
    } else {
      return;
    }
    apply();
  });

  let dragStart = null;
  let dragFrame = 0;
  let dragClientX = 0;
  const flushDrag = () => {
    if (!dragStart) return;
    width = widthFromPointer(dragStart.width, dragClientX - dragStart.x);
    apply(false);
  };
  handle.addEventListener("pointerdown", (event) => {
    dragStart = { x: event.clientX, width };
    dragClientX = event.clientX;
    handle.setPointerCapture?.(event.pointerId);
    document.body.classList.add("sidebar-resizing");
  });
  handle.addEventListener("pointermove", (event) => {
    if (!dragStart) return;
    dragClientX = event.clientX;
    if (dragFrame) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      flushDrag();
    });
  });
  const endDrag = () => {
    if (!dragStart) return;
    if (dragFrame) {
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
      flushDrag();
    }
    dragStart = null;
    document.body.classList.remove("sidebar-resizing");
    apply();
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
  handle.addEventListener("lostpointercapture", endDrag);
  handle.addEventListener("dblclick", () => {
    width = normalizeSidebar({}).width;
    apply();
  });

  apply(false);
  return {
    apply,
    values: () => ({ width, collapsed, min: bounds.min, max: bounds.max }),
    setWidth(next) {
      width = next;
      apply();
    },
    setCollapsed(next) {
      collapsed = Boolean(next);
      apply();
    },
  };
}
