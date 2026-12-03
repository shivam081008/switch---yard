/**
 * Date separators and message timestamps.
 *
 * Grouping uses the local calendar day, so a message at 23:59 and one at 00:01
 * fall on different days even when they are two minutes apart. Formatting goes
 * through Intl in the active language.
 */
import { formatDate, formatTime, t } from "./i18n.js";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight of the local day that contains the timestamp. */
export function startOfDay(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(Number(value));
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
}

export function sameDay(left, right) {
  const a = startOfDay(left);
  const b = startOfDay(right);
  return Boolean(a && b && a.getTime() === b.getTime());
}

/** Calendar day difference, robust across DST because it compares midnights. */
export function daysBetween(value, now = Date.now()) {
  const start = startOfDay(value);
  const end = startOfDay(now);
  if (!start || !end) return null;
  return Math.round((end.getTime() - start.getTime()) / DAY_MS);
}

export function dayBucket(value, now = Date.now()) {
  const difference = daysBetween(value, now);
  if (difference === null) return "older";
  if (difference <= 0) return "today";
  if (difference === 1) return "yesterday";
  if (difference <= 7) return "week";
  if (difference <= 30) return "month";
  return "older";
}

export const BUCKET_LABEL_KEYS = Object.freeze({
  today: "date.today",
  yesterday: "date.yesterday",
  week: "date.previousWeek",
  month: "date.previousMonth",
  older: "date.older",
});

/** Separator identity and label for one message. */
export function bucketForMessage(value, now = Date.now()) {
  const start = startOfDay(value);
  return {
    key: start ? String(start.getTime()) : "unknown",
    label: separatorLabel(value, now),
  };
}

export function separatorLabel(value, now = Date.now()) {
  const bucket = dayBucket(value, now);
  if (bucket === "today" || bucket === "yesterday") return t(BUCKET_LABEL_KEYS[bucket]);
  return formatDate(value, { dateStyle: "medium" });
}

/** Short time of day, localized. */
export function messageTime(value) {
  return formatTime(value);
}

/** Full date and time for the hover and focus title. */
export function fullDateTime(value) {
  return formatDate(value, { dateStyle: "full", timeStyle: "medium" });
}

/**
 * Insert separator markers into a message list. The result keeps the original
 * indices so virtualization can still work.
 */
export function withSeparators(messages, now = Date.now()) {
  const result = [];
  let lastBucket = null;
  (Array.isArray(messages) ? messages : []).forEach((message, index) => {
    const stamp = message && message.createdAt ? message.createdAt : now;
    const bucket = dayBucket(stamp, now);
    if (bucket !== lastBucket) {
      result.push({ type: "separator", index, label: separatorLabel(stamp, now), at: stamp });
      lastBucket = bucket;
    }
    result.push({ type: "message", index, message });
  });
  return result;
}
