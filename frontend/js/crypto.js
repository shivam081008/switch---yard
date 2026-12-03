/**
 * Passphrase based key encryption using Web Crypto.
 *
 * PBKDF2-SHA256 with a random 16 byte salt derives an AES-GCM key. Each save
 * uses a fresh 12 byte initialisation vector. The passphrase is never stored.
 */
export const PBKDF2_ITERATIONS = 310000;
export const KDF_NAME = "PBKDF2-SHA256";
export const VAULT_VERSION = 1;
const SALT_BYTES = 16;
const IV_BYTES = 12;

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VaultError";
    this.code = code;
  }
}

export function toBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let output = "";
  for (let index = 0; index < view.length; index += 3) {
    const first = view[index];
    const second = view[index + 1];
    const third = view[index + 2];
    output += BASE64_ALPHABET[first >> 2];
    output += BASE64_ALPHABET[((first & 3) << 4) | ((second || 0) >> 4)];
    output += second === undefined ? "=" : BASE64_ALPHABET[((second & 15) << 2) | ((third || 0) >> 6)];
    output += third === undefined ? "=" : BASE64_ALPHABET[third & 63];
  }
  return output;
}

export function fromBase64(text) {
  const clean = String(text).replace(/[^A-Za-z0-9+/]/g, "");
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let byteIndex = 0;
  let buffer = 0;
  let bits = 0;
  for (const character of clean) {
    buffer = (buffer << 6) | BASE64_ALPHABET.indexOf(character);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[byteIndex] = (buffer >> bits) & 255;
      byteIndex += 1;
    }
  }
  return bytes.slice(0, byteIndex);
}

function subtle() {
  const implementation = globalThis.crypto;
  if (!implementation || !implementation.subtle) {
    throw new VaultError(
      "unsupported",
      "This browser cannot encrypt keys. Use the session only storage mode instead."
    );
  }
  return implementation.subtle;
}

export function randomBytes(length) {
  const bytes = new Uint8Array(length);
  const implementation = globalThis.crypto;
  if (!implementation || typeof implementation.getRandomValues !== "function") {
    throw new VaultError("unsupported", "This browser cannot generate random values.");
  }
  implementation.getRandomValues(bytes);
  return bytes;
}

export async function deriveKey(passphrase, salt, iterations = PBKDF2_ITERATIONS) {
  if (typeof passphrase !== "string" || passphrase.length < 8) {
    throw new VaultError("weak_passphrase", "Use a passphrase with at least 8 characters.");
  }
  const encoder = new TextEncoder();
  const baseKey = await subtle().importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle().deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptJson(value, passphrase, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(passphrase, salt, iterations);
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = await subtle().encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return {
    version: VAULT_VERSION,
    kdf: KDF_NAME,
    iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptJson(payload, passphrase) {
  if (!payload || typeof payload !== "object") {
    throw new VaultError("corrupt", "The stored key file is not readable.");
  }
  if (payload.version !== VAULT_VERSION || payload.kdf !== KDF_NAME) {
    throw new VaultError("corrupt", "The stored key file uses an unknown format.");
  }
  const iterations = Number(payload.iterations);
  if (!Number.isInteger(iterations) || iterations < 100000) {
    throw new VaultError("corrupt", "The stored key file has invalid settings.");
  }
  let salt;
  let iv;
  let ciphertext;
  try {
    salt = fromBase64(payload.salt);
    iv = fromBase64(payload.iv);
    ciphertext = fromBase64(payload.ciphertext);
  } catch (error) {
    throw new VaultError("corrupt", "The stored key file is damaged.");
  }
  const key = await deriveKey(passphrase, salt, iterations);
  let plaintext;
  try {
    plaintext = await subtle().decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  } catch (error) {
    throw new VaultError("bad_passphrase", "That passphrase did not unlock the keys.");
  }
  try {
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch (error) {
    throw new VaultError("corrupt", "The stored key file is damaged.");
  }
}
