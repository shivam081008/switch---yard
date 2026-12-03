/**
 * Tab title status.
 *
 * When the tab is in the background the title carries a short status so the
 * answer can be noticed from another tab. The normal title returns as soon as
 * the page is focused, and the whole feature has a settings toggle.
 */
export const TAB_STATUSES = Object.freeze(["idle", "replying", "ready", "failed"]);

export function statusKey(status) {
  return {
    replying: "tab.replying",
    ready: "tab.ready",
    failed: "tab.failed",
  }[status] || "";
}

export function createTabTitle({
  documentRef = document,
  baseTitle = "",
  enabled = true,
  t = (key) => key,
} = {}) {
  let base = baseTitle || documentRef.title || "";
  let status = "idle";
  let active = Boolean(enabled);

  const visible = () => {
    try {
      return documentRef.visibilityState !== "hidden";
    } catch (error) {
      return true;
    }
  };

  const paint = () => {
    if (!active || status === "idle" || visible()) {
      documentRef.title = base;
      return base;
    }
    const key = statusKey(status);
    const text = key ? t(key) : "";
    documentRef.title = text ? `${text} | ${base}` : base;
    return documentRef.title;
  };

  const onVisibility = () => {
    if (visible() && (status === "ready" || status === "failed")) status = "idle";
    paint();
  };
  try {
    documentRef.addEventListener("visibilitychange", onVisibility);
  } catch (error) {
    /* a fake document in tests may not support listeners */
  }

  return {
    setBaseTitle(title) {
      base = String(title || "");
      paint();
    },
    setStatus(next) {
      status = TAB_STATUSES.includes(next) ? next : "idle";
      return paint();
    },
    status() {
      return status;
    },
    setEnabled(value) {
      active = Boolean(value);
      if (!active) status = "idle";
      return paint();
    },
    destroy() {
      try {
        documentRef.removeEventListener("visibilitychange", onVisibility);
      } catch (error) {
        /* nothing to remove */
      }
    },
  };
}
