/**
 * Image records and their IndexedDB storage.
 *
 * Images are kept as Blobs, never as base64 inside chat JSON. A message only
 * references image ids. Records follow the same trash, undo and purge rules as
 * messages, and the bytes are exactly what the provider returned unless the
 * user turns on prompt metadata for PNG files.
 */
import { createId } from "./storage.js";

export const IMAGE_TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const OBJECT_URLS = new Map();

/** One Blob URL per image id, reused by the chat and the gallery. */
export function imageObjectUrl(record) {
  if (!record || !record.blob) return "";
  const existing = OBJECT_URLS.get(record.id);
  if (existing) return existing;
  const url = URL.createObjectURL(record.blob);
  OBJECT_URLS.set(record.id, url);
  return url;
}

export function releaseImageUrl(id) {
  const url = OBJECT_URLS.get(id);
  if (!url) return;
  URL.revokeObjectURL(url);
  OBJECT_URLS.delete(id);
}

export function releaseAllImageUrls() {
  for (const url of OBJECT_URLS.values()) URL.revokeObjectURL(url);
  OBJECT_URLS.clear();
}

export function base64ToBytes(encoded) {
  const text = String(encoded || "");
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function base64ToBlob(encoded, mime) {
  const bytes = base64ToBytes(encoded);
  return new Blob([bytes], { type: mime || "application/octet-stream" });
}

export async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export async function blobToDataUrl(blob) {
  const encoded = await blobToBase64(blob);
  return `data:${blob.type || "image/png"};base64,${encoded}`;
}

export async function dataUrlToBlob(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
    String(dataUrl || "")
  );
  if (!match) return null;
  return base64ToBlob(match[2], match[1]);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/**
 * Insert a PNG tEXt chunk with the prompt. The original image data is kept
 * byte for byte; only a metadata chunk is added, and only when asked.
 */
export function embedPngPrompt(bytes, prompt) {
  const text = String(prompt || "").slice(0, 2000);
  if (!text) return bytes;
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (signature.some((byte, index) => bytes[index] !== byte)) return bytes;
  if (bytes.length < 33) return bytes;
  const encoder = new TextEncoder();
  const keyword = encoder.encode("prompt\0");
  const body = encoder.encode(text);
  const data = new Uint8Array(keyword.length + body.length);
  data.set(keyword, 0);
  data.set(body, keyword.length);
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(encoder.encode("tEXt"), 4);
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput));
  const insertAt = 33;
  const output = new Uint8Array(bytes.length + chunk.length);
  output.set(bytes.subarray(0, insertAt), 0);
  output.set(chunk, insertAt);
  output.set(bytes.subarray(insertAt), insertAt + chunk.length);
  return output;
}

/** Build one stored record from a normalised provider result. */
export function buildImageRecord(result, meta = {}) {
  const mime = result.mime === "image/jpeg" || result.mime === "image/webp" ? result.mime : "image/png";
  let bytes = base64ToBytes(result.data);
  if (meta.embedPrompt && mime === "image/png" && meta.prompt) {
    bytes = embedPngPrompt(bytes, meta.prompt);
  }
  const blob = new Blob([bytes], { type: mime });
  return {
    id: createId(),
    chatId: String(meta.chatId || ""),
    messageId: String(meta.messageId || ""),
    prompt: String(meta.prompt || "").slice(0, 4000),
    revisedPrompt: result.revisedPrompt ? String(result.revisedPrompt).slice(0, 2000) : "",
    provider: String(meta.provider || ""),
    model: String(meta.model || ""),
    width: Math.max(0, Math.round(Number(result.width) || 0)),
    height: Math.max(0, Math.round(Number(result.height) || 0)),
    seed: Number.isFinite(Number(result.seed)) ? Number(result.seed) : null,
    createdAt: Number(meta.createdAt) || Date.now(),
    size: blob.size,
    mime,
    blob,
    deletedAt: null,
  };
}

/** Turn one validated import entry into a stored record, keeping its id. */
export async function importedImageRecord(raw) {
  const blob = await dataUrlToBlob(raw.dataUrl || raw.data);
  return {
    id: raw.id,
    chatId: raw.chatId || "",
    messageId: raw.messageId || "",
    prompt: raw.prompt || "",
    revisedPrompt: raw.revisedPrompt || "",
    provider: raw.provider || "",
    model: raw.model || "",
    width: raw.width || 0,
    height: raw.height || 0,
    seed: Number.isFinite(raw.seed) ? raw.seed : null,
    createdAt: raw.createdAt || Date.now(),
    size: blob.size,
    mime: blob.type,
    blob,
    deletedAt: null,
  };
}

export function createImageLibrary({ database = null } = {}) {
  const memory = new Map();
  const hasDatabase = Boolean(database && database.putImage);

  return {
    async add(record) {
      if (hasDatabase) await database.putImage(record);
      else memory.set(record.id, record);
      return record;
    },
    async addMany(records) {
      const kept = [];
      for (const record of records) kept.push(await this.add(record));
      return kept;
    },
    async get(id) {
      if (hasDatabase) return database.getImage(id);
      return memory.get(id) || null;
    },
    async list({ includeDeleted = false } = {}) {
      const all = hasDatabase ? await database.getAllImages() : Array.from(memory.values());
      const list = (all || []).filter((entry) => entry && entry.blob);
      return includeDeleted ? list : list.filter((entry) => !entry.deletedAt);
    },
    async remove(id) {
      if (hasDatabase) return database.deleteImage(id);
      memory.delete(id);
      return true;
    },
    async softDelete(id, now = Date.now()) {
      const record = await this.get(id);
      if (!record) return null;
      const next = { ...record, deletedAt: now };
      if (hasDatabase) await database.putImage(next);
      else memory.set(id, next);
      return next;
    },
    async restore(id) {
      const record = await this.get(id);
      if (!record) return null;
      const next = { ...record, deletedAt: null };
      if (hasDatabase) await database.putImage(next);
      else memory.set(id, next);
      return next;
    },
    async purgeExpired(now = Date.now()) {
      const all = await this.list({ includeDeleted: true });
      const expired = all.filter(
        (entry) => entry.deletedAt && now - entry.deletedAt > IMAGE_TRASH_DAYS * DAY_MS
      );
      for (const entry of expired) await this.remove(entry.id);
      return expired.map((entry) => entry.id);
    },
    async clear() {
      if (hasDatabase && database.clearImages) return database.clearImages();
      memory.clear();
      return true;
    },
    memorySize() {
      return memory.size;
    },
  };
}

export function imageStorageReport(records, limitBytes) {
  const active = records.filter((entry) => !entry.deletedAt);
  const totalBytes = active.reduce((sum, entry) => sum + Number(entry.size || entry.blob?.size || 0), 0);
  const limit = Math.max(0, Number(limitBytes) || 0);
  return {
    count: active.length,
    bytes: totalBytes,
    limit,
    percent: limit > 0 ? Math.min(100, Math.round((totalBytes / limit) * 100)) : 0,
    overLimit: limit > 0 && totalBytes > limit,
  };
}

/** Images older than a cutoff date, for the cleanup tool. */
export function imagesBefore(records, cutoff) {
  const limit = Number(cutoff);
  if (!Number.isFinite(limit)) return [];
  return records.filter((entry) => Number(entry.createdAt) < limit);
}

export function imagesForChat(records, chatId) {
  return records.filter((entry) => entry.chatId === chatId);
}

/** Prompt text with a short note, for a text model's history. */
export function historyContentForMessage(message, note) {
  if (!message || !Array.isArray(message.images) || !message.images.length) {
    return String(message && message.content ? message.content : "");
  }
  const prompt = String(message.imagePrompt || message.content || "").trim();
  return `${prompt}${note ? ` ${note}` : ""}`.trim();
}

export function imageAltText(record, t) {
  if (!record) return "";
  const prompt = String(record.prompt || "").replace(/\s+/g, " ").trim();
  const cut = prompt.length > 120 ? `${prompt.slice(0, 117)}...` : prompt;
  return t("image.alt", {
    prompt: cut || t("image.altFallback"),
    model: record.model || record.provider || "",
  });
}

export function imageFilename(record, index = 1) {
  const date = new Date(Number(record.createdAt) || Date.now()).toISOString().slice(0, 10);
  const ext = record.mime === "image/jpeg" ? "jpg" : record.mime === "image/webp" ? "webp" : "png";
  return `switchyard-image-${date}-${index}.${ext}`;
}

/** Records ready for a JSON export: base64 payload, never inline in a chat. */
export async function exportImageRecords(records) {
  const output = [];
  for (const record of records) {
    if (!record || !record.blob) continue;
    output.push({
      id: record.id,
      chatId: record.chatId,
      messageId: record.messageId,
      prompt: record.prompt,
      revisedPrompt: record.revisedPrompt,
      provider: record.provider,
      model: record.model,
      width: record.width,
      height: record.height,
      seed: record.seed,
      createdAt: record.createdAt,
      mime: record.mime,
      data: await blobToDataUrl(record.blob),
    });
  }
  return output;
}

/** Records for a local snapshot, only when the user opted in. */
export async function snapshotImageRecords(records) {
  return exportImageRecords(records);
}
