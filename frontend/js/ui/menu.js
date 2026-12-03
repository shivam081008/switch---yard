/** A small action menu anchored to a button. */
import { el } from "./dom.js";
import { icon } from "./icons.js";

let activeMenu = null;
let removeListeners = null;
let activeAnchor = null;

export function closeMenu() {
  if (removeListeners) removeListeners();
  removeListeners = null;
  if (activeMenu) activeMenu.remove();
  activeMenu = null;
  if (activeAnchor) {
    activeAnchor.setAttribute("aria-expanded", "false");
    activeAnchor = null;
  }
}

/**
 * Open a menu next to an anchor button.
 * items: [{ label, icon, danger, onSelect }]
 */
export function openMenu(anchor, items, { label = "Actions" } = {}) {
  closeMenu();
  if (!anchor || !items.length) return;

  const menu = el("div", { class: "menu", role: "menu", "aria-label": label });
  const buttons = [];

  for (const item of items) {
    const button = el(
      "button",
      {
        class: `menu-item${item.danger ? " menu-item-danger" : ""}`,
        type: "button",
        role: "menuitem",
      },
      [item.icon ? icon(item.icon, { size: 14 }) : null, el("span", { text: item.label })]
    );
    button.addEventListener("click", () => {
      closeMenu();
      item.onSelect();
    });
    menu.append(button);
    buttons.push(button);
  }

  document.body.append(menu);

  const rect = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  let left = rect.right - width;
  let top = rect.bottom + 4;
  if (left < 8) left = 8;
  if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  activeMenu = menu;
  activeAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  buttons[0].focus();

  const onPointerDown = (event) => {
    if (menu.contains(event.target) || anchor.contains(event.target)) return;
    closeMenu();
  };
  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      anchor.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = (index + step + buttons.length) % buttons.length;
    buttons[next].focus();
  };
  /* Focusing the first item can nudge the page and fire a scroll event. Ignore
     scroll and resize for a moment so the menu is not closed by its own
     opening. */
  const openedAt = Date.now();
  const onOther = () => {
    if (Date.now() - openedAt < 120) return;
    closeMenu();
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("scroll", onOther, true);
  window.addEventListener("resize", onOther);

  removeListeners = () => {
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("scroll", onOther, true);
    window.removeEventListener("resize", onOther);
  };
}
