/**
 * Local snapshots of chat data.
 *
 * A small rolling set is kept in IndexedDB. A snapshot is taken after a large
 * change or at most once a day. Snapshots never contain keys. When stored data
 * fails validation the recovery screen offers the latest valid snapshot, an
 * export of the damaged data, or a fresh start after confirmation.
 */

export const SNAPSHOT_LIMIT = 3;
export const SNAPSHOT_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const LARGE_CHANGE_BYTES = 200 * 1024;
export const SNAPSHOT_STORE = "snapshots";

export function snapshotBytes(chats) {
  try {
    return new TextEncoder().encode(JSON.stringify(chats || [])).length;
  } catch (error) {
    return 0;
  }
}

export function shouldSnapshot(snapshots, { now = Date.now(), force = false, bytes = 0 } = {}) {
  const list = Array.isArray(snapshots) ? snapshots : [];
  if (!list.length) return true;
  if (force) return true;
  if (bytes >= LARGE_CHANGE_BYTES) return true;
  const latest = Math.max(...list.map((entry) => Number(entry && entry.createdAt) || 0));
  return now - latest >= SNAPSHOT_MIN_INTERVAL_MS;
}

/**
 * Add a snapshot and keep the newest `limit`. The input list is not changed.
 */
export function rotateSnapshots(snapshots, snapshot, { limit = SNAPSHOT_LIMIT } = {}) {
  const list = (Array.isArray(snapshots) ? snapshots : [])
    .filter((entry) => entry && Number.isFinite(Number(entry.createdAt)))
    .map((entry) => (entry.id ? entry : { ...entry, id: `snap-${entry.createdAt}-existing` }));
  const next = [{ id: `snap-${snapshot.createdAt}-${list.length}`, ...snapshot }, ...list];
  next.sort((left, right) => Number(right.createdAt) - Number(left.createdAt));
  return next.slice(0, Math.max(1, limit));
}

export function validateSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return false;
  if (!Array.isArray(snapshot.chats)) return false;
  if (snapshot.keys !== undefined) return false;
  return snapshot.chats.every((chat) => chat && typeof chat === "object" && typeof chat.title === "string");
}

export function latestValidSnapshot(snapshots) {
  const list = (Array.isArray(snapshots) ? snapshots : [])
    .filter(validateSnapshot)
    .sort((left, right) => Number(right.createdAt) - Number(left.createdAt));
  return list[0] || null;
}

/** A damaged payload is offered as a download, never discarded silently. */
export function damagedExport(raw, now = Date.now()) {
  return JSON.stringify(
    { app: "switchyard-damaged", exportedAt: new Date(now).toISOString(), raw },
    null,
    2
  );
}

/* IndexedDB wiring. The pure functions above are what the tests use. */
export function openSnapshotStore(indexedDbRef = typeof indexedDB === "undefined" ? null : indexedDB) {
  if (!indexedDbRef) return Promise.resolve(null);
  return new Promise((resolve) => {
    let request;
    try {
      request = indexedDbRef.open("switchyard-snapshots", 1);
    } catch (error) {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SNAPSHOT_STORE)) {
        database.createObjectStore(SNAPSHOT_STORE, { keyPath: "id" });
      }
    };
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
    request.onsuccess = () => {
      const database = request.result;
      const store = (mode) => database.transaction(SNAPSHOT_STORE, mode).objectStore(SNAPSHOT_STORE);
      resolve({
        all() {
          return new Promise((done, fail) => {
            const get = store("readonly").getAll();
            get.onsuccess = () => done(get.result || []);
            get.onerror = () => fail(get.error);
          });
        },
        put(snapshot) {
          return new Promise((done, fail) => {
            const put = store("readwrite").put(snapshot);
            put.onsuccess = () => done(true);
            put.onerror = () => fail(put.error);
          });
        },
        remove(id) {
          return new Promise((done, fail) => {
            const remove = store("readwrite").delete(id);
            remove.onsuccess = () => done(true);
            remove.onerror = () => fail(remove.error);
          });
        },
        clear() {
          return new Promise((done, fail) => {
            const clear = store("readwrite").clear();
            clear.onsuccess = () => done(true);
            clear.onerror = () => fail(clear.error);
          });
        },
      });
    };
  });
}

export async function takeSnapshot(store, chats, { now = Date.now(), force = false, images = null } = {}) {
  if (!store) return null;
  try {
    const existing = await store.all();
    const bytes = snapshotBytes(chats);
    if (!shouldSnapshot(existing, { now, force, bytes })) return null;
    const snapshot = { chats, createdAt: now };
    if (Array.isArray(images) && images.length) snapshot.images = images;
    const kept = rotateSnapshots(existing, snapshot);
    for (const entry of kept) await store.put(entry);
    for (const entry of existing) {
      if (!kept.some((item) => item.id === entry.id)) {
        /* old snapshots fall out of the rolling set */
        if (typeof store.remove === "function") await store.remove(entry.id);
      }
    }
    return kept[0];
  } catch (error) {
    return null;
  }
}
