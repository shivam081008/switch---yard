/**
 * Resizable and collapsible chat list.
 *
 * The handle is a real separator with aria values. Arrow keys step it by the
 * same amount as a drag. Width and collapsed state are saved in settings, so
 * the choice survives a reload. Below the desktop breakpoint the same aside is
 * an overlay panel, and the resize handle is hidden.
 */
import { el, qs } from "./ui/dom.js";
import { icon } from "./ui/icons.js";
import { t } from "./i18n.js";
import { normalizeSidebar, separatorValues, stepSidebarWidth, widthFromPointer } from "./sidebar.js";

export function setupSidebar({ getSettings, update, onToggle } = {}) {
  const layout = qs(".chat-layout");
  const aside = qs("#chat-sidebar");
  if (!layout || !aside) return null;
  let { width, collapsed } = normalizeSidebar(getSettings ? getSettings() : {});

  const apply = (persist = true) => {
    document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
    document.body.classList.toggle("sidebar-collapsed", collapsed);
    handle.setAttribute("aria-valuenow", String(separatorValues(width).now));
    handle.setAttribute("aria-valuetext", `${width}px`);
    handle.tabIndex = collapsed ? -1 : 0;
    collapseButton.setAttribute("aria-expanded", String(!collapsed));
    collapseButton.setAttribute(
      "aria-label",
      t(collapsed ? "sidebar.expand" : "sidebar.collapse")
    );
    collapseButton.title = collapseButton.getAttribute("aria-label");
    if (persist && update) update({ sidebarWidth: width, sidebarCollapsed: collapsed });
  };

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

  collapseButton.addEventListener("click", () => {
    collapsed = !collapsed;
    apply();
    if (onToggle) onToggle(collapsed);
  });

  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    width = stepSidebarWidth(width, event.key === "ArrowRight" ? 1 : -1);
    apply();
  });

  let dragStart = null;
  handle.addEventListener("pointerdown", (event) => {
    dragStart = { x: event.clientX, width };
    handle.setPointerCapture?.(event.pointerId);
    document.body.classList.add("sidebar-resizing");
  });
  handle.addEventListener("pointermove", (event) => {
    if (!dragStart) return;
    width = widthFromPointer(dragStart.width, event.clientX - dragStart.x);
    apply(false);
  });
  const endDrag = () => {
    if (!dragStart) return;
    dragStart = null;
    document.body.classList.remove("sidebar-resizing");
    apply();
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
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
  };
}
