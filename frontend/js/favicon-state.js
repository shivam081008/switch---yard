/**
 * Swap the favicon while the tab is in the background.
 *
 * The variants are preloaded once so the first swap does not wait for a
 * network request. The icon link is restored to idle when the tab is focused.
 */
import { faviconFor, nextStateAfterReply, shouldSwapFavicon } from "./favicon.js";

export function installFavicon({ documentRef = document } = {}) {
  const doc = documentRef;
  const link = doc.querySelector('link[rel="icon"][type="image/svg+xml"]') || doc.querySelector('link[rel="icon"]');
  if (!link) return { set() {}, restore() {}, state: () => "idle" };
  const original = link.getAttribute("href") || faviconFor("idle");
  let current = original.replace(/\?.*$/, "");
  let state = "idle";
  let timer = 0;

  const apply = (next) => {
    state = next;
    const href = faviconFor(next);
    link.setAttribute("href", `${href}?v=${encodeURIComponent(href.split("-")[1] || "idle")}`);
    current = href;
  };

  const set = (next) => {
    if (next === "idle") {
      restore();
      return;
    }
    if (!shouldSwapFavicon({ hidden: doc.visibilityState !== "visible", state: next, current })) return;
    apply(next);
  };

  function restore() {
    window.clearTimeout(timer);
    apply("idle");
  }

  const onVisibility = () => {
    if (doc.visibilityState === "visible") restore();
  };
  doc.addEventListener("visibilitychange", onVisibility);
  doc.addEventListener("focus", restore);

  const finish = ({ failed = false } = {}) => {
    const next = nextStateAfterReply({ failed, hidden: doc.visibilityState !== "visible" });
    if (next === "idle") {
      restore();
      return;
    }
    apply(next);
    timer = window.setTimeout(() => apply("idle"), 8000);
  };

  return { set, finish, restore, state: () => state };
}
