/** Small DOM helpers used by every page. All output is created as nodes. */
import {
  formatDate as formatDateI18n,
  formatRelative as formatRelativeI18n,
  formatTime as formatTimeI18n,
} from "../i18n.js";

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") {
      node.className = value;
    } else if (key === "text") {
      node.textContent = String(value);
    } else if (key === "dataset") {
      for (const [dataKey, dataValue] of Object.entries(value)) {
        node.dataset[dataKey] = String(dataValue);
      }
    } else if (key === "on") {
      for (const [eventName, handler] of Object.entries(value)) {
        node.addEventListener(eventName, handler);
      }
    } else if (key in node && key !== "list" && key !== "form") {
      try {
        node[key] = value;
      } catch (error) {
        node.setAttribute(key, String(value));
      }
    } else {
      node.setAttribute(key, String(value));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function clear(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

export function setText(node, value) {
  if (node) node.textContent = value === null || value === undefined ? "" : String(value);
}

export function formatDate(timestamp) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return "";
  return formatDateI18n(value);
}

export function formatTime(timestamp) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return "";
  return formatTimeI18n(value);
}

export function formatRelative(timestamp, now = Date.now()) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return "";
  return formatRelativeI18n(value, now);
}

export async function copyToClipboard(text) {
  const value = String(text || "");
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (error) {
    /* fall through to the textarea fallback */
  }
  const helper = el("textarea", { class: "clipboard-helper", readonly: true, value });
  helper.setAttribute("aria-hidden", "true");
  document.body.append(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch (error) {
    copied = false;
  }
  helper.remove();
  return copied;
}

export function paramFromLocation(name, search = window.location.search) {
  try {
    return new URLSearchParams(search).get(name);
  } catch (error) {
    return null;
  }
}

export function navigate(url, { replace = false } = {}) {
  if (replace) {
    window.location.replace(url);
  } else {
    window.location.assign(url);
  }
}
