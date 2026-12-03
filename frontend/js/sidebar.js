/**
 * Sidebar geometry and chat list grouping.
 *
 * Width and collapsed state are stored in settings. The handle steps with the
 * arrow keys by the same amounts as a drag, and both paths clamp to the same
 * bounds.
 */
import { dayBucket, BUCKET_LABEL_KEYS } from "./datetime.js";

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 264;
export const SIDEBAR_STEP = 16;

export function clampSidebarWidth(value) {
  const width = Number(value);
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT;
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width)));
}

export function normalizeSidebar({ width = SIDEBAR_DEFAULT, collapsed = false } = {}) {
  return { width: clampSidebarWidth(width), collapsed: Boolean(collapsed) };
}

export function stepSidebarWidth(width, direction) {
  return clampSidebarWidth(clampSidebarWidth(width) + Math.sign(Number(direction) || 0) * SIDEBAR_STEP);
}

/** aria-valuenow / valuemin / valuemax for the separator handle. */
export function separatorValues(width) {
  const value = clampSidebarWidth(width);
  return { now: value, min: SIDEBAR_MIN, max: SIDEBAR_MAX };
}

export function widthFromPointer(startWidth, deltaX) {
  return clampSidebarWidth(startWidth + Number(deltaX || 0));
}

export const GROUP_ORDER = Object.freeze(["pinned", "today", "yesterday", "week", "older"]);

export const GROUP_LABEL_KEYS = Object.freeze({
  pinned: "sidebar.group.pinned",
  today: "sidebar.group.today",
  yesterday: "sidebar.group.yesterday",
  week: "sidebar.group.previous7",
  older: "sidebar.group.older",
});

/**
 * Sort chats with pinned entries first, then newest first, and assign a date
 * group. Archived chats are filtered by the caller.
 */
export function groupChats(chats, now = Date.now()) {
  const list = (Array.isArray(chats) ? chats : [])
    .filter(Boolean)
    .slice()
    .sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.updatedAt - left.updatedAt);
  const groups = new Map(GROUP_ORDER.map((id) => [id, []]));
  for (const chat of list) {
    const id = chat.pinned ? "pinned" : dayBucket(chat.updatedAt, now) === "week" ? "week" : dayBucket(chat.updatedAt, now) === "month" ? "older" : dayBucket(chat.updatedAt, now);
    const key = groups.has(id) ? id : "older";
    groups.get(key).push(chat);
  }
  return GROUP_ORDER.map((id) => ({
    id,
    labelKey: GROUP_LABEL_KEYS[id],
    chats: groups.get(id),
  })).filter((group) => group.chats.length > 0);
}

/** Label for a chat row, used by the group heading semantics in tests. */
export function groupLabelKey(id) {
  return GROUP_LABEL_KEYS[id] || GROUP_LABEL_KEYS.older;
}
