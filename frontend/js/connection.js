/**
 * Connection banner and send gating.
 *
 * The browser online and offline events drive a small state machine: offline
 * shows the warning banner, coming back shows a short "you are back" message,
 * and both can be dismissed without changing the real connection state.
 */
export function connectionState(previous, online) {
  const wasOnline = previous ? previous.online : true;
  const dismissed = previous ? Boolean(previous.dismissed) : false;
  return {
    online: Boolean(online),
    dismissed: online && !wasOnline ? false : dismissed,
    restored: Boolean(online) && !wasOnline,
    changed: Boolean(online) !== wasOnline,
  };
}

export function bannerFor(state, t) {
  if (!state || state.online) {
    return state && state.restored && !state.dismissed
      ? { kind: "online", text: t("connection.back") }
      : null;
  }
  return { kind: "offline", text: t("connection.offline") };
}

export function createConnectionMonitor({ windowRef = window, onChange = () => {} } = {}) {
  let state = connectionState(null, windowRef.navigator ? windowRef.navigator.onLine !== false : true);
  const emit = () => onChange(state);
  const online = () => {
    state = connectionState(state, true);
    emit();
  };
  const offline = () => {
    state = connectionState(state, false);
    emit();
  };
  windowRef.addEventListener("online", online);
  windowRef.addEventListener("offline", offline);
  return {
    state: () => state,
    isOnline: () => state.online,
    dismiss() {
      state = { ...state, dismissed: true, restored: false };
      emit();
    },
    stop() {
      windowRef.removeEventListener("online", online);
      windowRef.removeEventListener("offline", offline);
    },
  };
}

/** Send is blocked offline, with a reason the interface can announce. */
export function sendBlockedReason({ online, hasText, hasModel, streaming }) {
  if (streaming) return "streaming";
  if (!hasText) return "empty";
  if (!hasModel) return "noModel";
  if (!online) return "offline";
  return "";
}
