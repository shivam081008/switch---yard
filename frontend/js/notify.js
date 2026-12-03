/**
 * Optional reply-finished alerts.
 *
 * Sound uses a short local tone file and never plays without the opt-in.
 * Notifications contain only a generic translated status, never a message or a
 * key. Permission is requested from Settings when the option is turned on.
 */
import { t } from "./i18n.js";
import { notificationAction, shouldAlert, statusBodyKey, statusTitleKey } from "./notifications.js";

let audio = null;

export function playTone(volume) {
  try {
    if (!audio) {
      audio = new Audio("/assets/notify.wav");
      audio.preload = "auto";
    }
    audio.volume = Math.min(1, Math.max(0, Number(volume)));
    audio.currentTime = 0;
    const played = audio.play();
    if (played && typeof played.catch === "function") played.catch(() => {});
    return true;
  } catch (error) {
    return false;
  }
}

export async function requestNotificationPermission() {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch (error) {
    return "denied";
  }
}

/** Alert only when the tab is hidden, the option is on and permission exists. */
export function alertIfAllowed({ settings, hidden, outcome = "finished" }) {
  const permission = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
  const wantsDesktop = notificationAction({
    enabled: Boolean(settings && settings.notificationDesktop),
    permission,
    supported: permission !== "unsupported",
  });
  const visible = typeof document === "undefined" ? true : document.visibilityState === "visible";
  const hiddenNow = typeof hidden === "boolean" ? hidden : !visible;
  if (settings && settings.notificationSound && shouldAlert({ enabled: true, hidden: hiddenNow })) {
    playTone(settings.notificationVolume);
  }
  if (!shouldAlert({ enabled: Boolean(settings && settings.notificationDesktop), hidden: hiddenNow, permission })) {
    return false;
  }
  if (wantsDesktop === "denied" || wantsDesktop === "unsupported") return false;
  try {
    new Notification(t(statusTitleKey(outcome)), {
      body: t(statusBodyKey(outcome)),
      tag: "switchyard-reply",
      silent: true,
    });
    return true;
  } catch (error) {
    return false;
  }
}
