/**
 * Keeping several tabs consistent.
 *
 * Small events (settings, locks, deletes, key status) go over BroadcastChannel
 * with a storage event fallback. Chat writes take a Web Lock so two tabs cannot
 * read-modify-write the same record at once. Every chat carries a version
 * number; when both tabs changed the same chat from the same base version, both
 * copies are kept and the user is told about the conflict.
 */

export const TAB_CHANNEL = "switchyard.tabs";
export const CHAT_LOCK = "switchyard.chats.write";
export const TAB_EVENT = Object.freeze({
  settings: "settings",
  chats: "chats",
  chat: "chat",
  trash: "trash",
  lock: "lock",
  cleared: "cleared",
  deleted: "deleted",
  keyStatus: "keyStatus",
});

export function chatVersion(chat) {
  const version = Number(chat && chat.version);
  return Number.isInteger(version) && version > 0 ? version : 1;
}

function sameContent(left, right) {
  return (
    left.title === right.title &&
    (left.messages || []).length === (right.messages || []).length &&
    Number(left.updatedAt) === Number(right.updatedAt)
  );
}

/**
 * Compare two copies of one chat.
 * accept: the stored copy is newer and should replace the local one
 * keep: a local change is newer, nothing to do
 * conflict: both changed from the same base, keep both
 */
export function resolveChatConflict(local, remote) {
  if (!local) return { action: "accept", chat: remote };
  if (!remote) return { action: "keep", chat: local };
  const localVersion = chatVersion(local);
  const remoteVersion = chatVersion(remote);
  if (remoteVersion > localVersion) return { action: "accept", chat: remote };
  if (localVersion > remoteVersion) return { action: "keep", chat: local };
  if (sameContent(local, remote)) return { action: "same", chat: local };
  return { action: "conflict", chat: local, remote };
}

/** The extra copy kept on a conflict, marked in its title. */
export function conflictedCopy(remote, suffix, now = Date.now()) {
  return {
    ...remote,
    id: `${remote.id}-copy-${now}`,
    title: `${remote.title}${suffix}`,
    pinned: false,
    updatedAt: Math.max(Number(remote.updatedAt) || 0, now),
    version: chatVersion(remote),
  };
}

export function bumpChatVersion(chat, now = Date.now()) {
  return { ...chat, version: chatVersion(chat) + 1, updatedAt: now };
}

/**
 * Create the cross-tab channel. Returns a handle with post, close and the
 * current mode. Falls back to the storage event when BroadcastChannel is
 * missing.
 */
export function createTabSync({ onEvent = () => {}, channelFactory, windowRef } = {}) {
  const win = windowRef || (typeof window === "undefined" ? null : window);
  let channel = null;
  let mode = "memory";
  const factory = channelFactory || (typeof BroadcastChannel === "function" ? (name) => new BroadcastChannel(name) : null);

  const onStorage = (event) => {
    if (!event || event.key !== "switchyard.tabs.event" || !event.newValue) return;
    try {
      onEvent(JSON.parse(event.newValue));
    } catch (error) {
      /* ignore a malformed event from another tab */
    }
  };

  if (factory) {
    try {
      channel = factory(TAB_CHANNEL);
      mode = "broadcast";
      channel.addEventListener("message", (event) => {
        if (event && event.data) onEvent(event.data);
      });
    } catch (error) {
      channel = null;
    }
  }
  if (!channel && win && typeof win.addEventListener === "function") {
    win.addEventListener("storage", onStorage);
    mode = "storage";
  }

  return {
    mode,
    post(type, payload = {}) {
      const event = { type, payload, at: Date.now() };
      if (channel) {
        try {
          channel.postMessage(event);
          return;
        } catch (error) {
          /* fall through to storage */
        }
      }
      try {
        if (win && win.localStorage) {
          win.localStorage.setItem("switchyard.tabs.event", JSON.stringify(event));
          win.localStorage.removeItem("switchyard.tabs.event");
        }
      } catch (error) {
        /* storage may be blocked; the tab still works on its own */
      }
    },
    close() {
      if (channel && typeof channel.close === "function") channel.close();
      if (win && typeof win.removeEventListener === "function") {
        win.removeEventListener("storage", onStorage);
      }
      channel = null;
    },
  };
}

/** Run a chat write inside a Web Lock when the browser has one. */
export async function withChatLock(callback, { locks = typeof navigator !== "undefined" ? navigator.locks : null } = {}) {
  if (!locks || typeof locks.request !== "function") return callback();
  return locks.request(CHAT_LOCK, { mode: "exclusive" }, callback);
}
