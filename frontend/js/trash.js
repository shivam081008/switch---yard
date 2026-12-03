/**
 * Trash for deleted chats and messages.
 *
 * Deleting moves the record here instead of dropping it, so the toast can offer
 * Undo for ten seconds and the Chats page can offer a Trash view. Entries older
 * than thirty days are purged on the next read. Nothing leaves the browser.
 */
export const TRASH_KEY = "switchyard.trash";
export const TRASH_RETENTION_DAYS = 30;
export const UNDO_WINDOW_MS = 10000;

function retentionMs() {
  return TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
}

function read(area) {
  const raw = area.get(TRASH_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

function write(area, entries) {
  area.set(TRASH_KEY, entries.slice(0, 200));
  return entries;
}

/** Drop entries past the retention window. Returns the purged ids. */
export function purgeExpired(area, now = Date.now()) {
  const entries = read(area);
  const kept = [];
  const purged = [];
  for (const entry of entries) {
    const deletedAt = Number(entry && entry.deletedAt);
    if (!Number.isFinite(deletedAt) || deletedAt <= 0) {
      purged.push(entry && entry.id);
      continue;
    }
    if (now - deletedAt > retentionMs()) purged.push(entry.id);
    else kept.push(entry);
  }
  if (purged.length) write(area, kept);
  return purged;
}

export function createTrashStore(area, { now = () => Date.now() } = {}) {
  return {
    add({ kind, id, payload, title = "" }) {
      purgeExpired(area, now());
      const entries = read(area);
      const entry = {
        trashId: `${kind}:${id}:${now()}`,
        kind: kind === "message" ? "message" : "chat",
        id: String(id),
        title: String(title || "").slice(0, 200),
        payload,
        deletedAt: now(),
      };
      entries.unshift(entry);
      write(area, entries);
      return entry;
    },
    list() {
      purgeExpired(area, now());
      return read(area);
    },
    get(trashId) {
      return this.list().find((entry) => entry.trashId === trashId) || null;
    },
    /** Remove one entry without restoring it. */
    drop(trashId) {
      const entries = read(area).filter((entry) => entry.trashId !== trashId);
      write(area, entries);
      return entries.length;
    },
    clear() {
      area.set(TRASH_KEY, []);
    },
    count() {
      return this.list().length;
    },
  };
}

/** Milliseconds left before an entry is purged, used for the Trash view text. */
export function daysUntilPurge(deletedAt, now = Date.now()) {
  const left = retentionMs() - (now - Number(deletedAt));
  if (!Number.isFinite(left)) return 0;
  return Math.max(0, Math.ceil(left / (24 * 60 * 60 * 1000)));
}
