/**
 * Reply-finished alerts.
 *
 * Both the sound and the browser notification are opt-in. Permission is asked
 * for only when the user turns the option on. The notification body is a
 * generic translated status and never contains message text.
 */

export const NOTIFY_EVENTS = Object.freeze(["finished", "failed"]);

export function clampVolume(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.4;
  return Math.min(1, Math.max(0, Math.round(number * 100) / 100));
}

/** What to do when the user flips the notification switch. */
export function notificationAction({ enabled, permission, supported = true }) {
  if (!enabled) return "off";
  if (!supported) return "unsupported";
  if (permission === "denied") return "denied";
  if (permission === "granted") return "show";
  return "request";
}

/** Alerts only when the tab is hidden and the user opted in. */
export function shouldAlert({ enabled, hidden, permission = "granted" } = {}) {
  return Boolean(enabled && hidden && permission === "granted");
}

export function statusTitleKey(outcome) {
  return outcome === "failed" ? "notify.failed" : "notify.finished";
}

export function statusBodyKey(outcome) {
  return outcome === "failed" ? "notify.failedNote" : "notify.finishedNote";
}
