/**
 * Favicon states.
 *
 * The variants are flat geometric changes of the same mark: idle, streaming
 * (a dot) and ready (a check). The icon is swapped only while the tab is in the
 * background and restored when the tab is focused again.
 */

export const FAVICON_VARIANTS = Object.freeze({
  idle: "/assets/favicon.svg",
  streaming: "/assets/favicon-streaming.svg",
  ready: "/assets/favicon-ready.svg",
});

export const FAVICON_STATES = Object.freeze(Object.keys(FAVICON_VARIANTS));

export function faviconFor(state) {
  return FAVICON_VARIANTS[FAVICON_STATES.includes(state) ? state : "idle"];
}

/** Only swap while hidden; a visible tab keeps the idle icon. */
export function shouldSwapFavicon({ hidden, state, current }) {
  if (!hidden) return false;
  if (state !== "streaming" && state !== "ready") return false;
  return current !== faviconFor(state);
}

/** After a reply finishes the ready state is shown, then it returns to idle. */
export function nextStateAfterReply({ failed = false, hidden = false } = {}) {
  if (failed) return "idle";
  return hidden ? "ready" : "idle";
}
