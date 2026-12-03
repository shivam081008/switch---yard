import test from "node:test";
import assert from "node:assert/strict";

import {
  PBKDF2_ITERATIONS,
  VaultError,
  decryptJson,
  deriveKey,
  encryptJson,
  fromBase64,
  randomBytes,
  toBase64,
} from "../js/crypto.js";

const PASSPHRASE = "correct horse battery staple";
const KEYS = { groq: "gsk_example_value_123", openai: "sk-example-value-456" };

test("base64 helpers round trip arbitrary bytes", () => {
  const bytes = new Uint8Array([0, 1, 2, 253, 254, 255, 65, 66]);
  const encoded = toBase64(bytes);
  assert.deepEqual(Array.from(fromBase64(encoded)), Array.from(bytes));
  assert.deepEqual(Array.from(fromBase64(toBase64(new Uint8Array([1, 2, 3])))), [1, 2, 3]);
});

test("random bytes differ between calls", () => {
  const first = toBase64(randomBytes(16));
  const second = toBase64(randomBytes(16));
  assert.notEqual(first, second);
  assert.equal(fromBase64(first).length, 16);
});

test("encrypt then decrypt returns the original object", async () => {
  const payload = await encryptJson(KEYS, PASSPHRASE);
  assert.equal(payload.version, 1);
  assert.equal(payload.kdf, "PBKDF2-SHA256");
  assert.equal(payload.iterations, PBKDF2_ITERATIONS);
  assert.ok(payload.salt && payload.iv && payload.ciphertext);
  assert.equal(JSON.stringify(payload).includes("gsk_example_value_123"), false);

  const restored = await decryptJson(payload, PASSPHRASE);
  assert.deepEqual(restored, KEYS);
});

test("each encryption uses a fresh salt and iv", async () => {
  const first = await encryptJson(KEYS, PASSPHRASE);
  const second = await encryptJson(KEYS, PASSPHRASE);
  assert.notEqual(first.salt, second.salt);
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.ciphertext, second.ciphertext);
});

test("a wrong passphrase fails cleanly without revealing data", async () => {
  const payload = await encryptJson(KEYS, PASSPHRASE);
  await assert.rejects(
    () => decryptJson(payload, "not the right passphrase"),
    (error) => {
      assert.ok(error instanceof VaultError);
      assert.equal(error.code, "bad_passphrase");
      assert.equal(error.message.includes("gsk_example"), false);
      return true;
    }
  );
});

test("a tampered ciphertext is rejected", async () => {
  const payload = await encryptJson(KEYS, PASSPHRASE);
  const bytes = fromBase64(payload.ciphertext);
  bytes[0] = bytes[0] ^ 0xff;
  const tampered = { ...payload, ciphertext: toBase64(bytes) };
  await assert.rejects(
    () => decryptJson(tampered, PASSPHRASE),
    (error) => error.code === "bad_passphrase"
  );
});

test("short passphrases are refused", async () => {
  await assert.rejects(
    () => deriveKey("short", randomBytes(16)),
    (error) => error.code === "weak_passphrase"
  );
});

test("unknown vault formats are refused", async () => {
  await assert.rejects(
    () => decryptJson({ version: 99, kdf: "other" }, PASSPHRASE),
    (error) => error.code === "corrupt"
  );
  await assert.rejects(
    () => decryptJson({ version: 1, kdf: "PBKDF2-SHA256", iterations: 10, salt: "", iv: "", ciphertext: "" }, PASSPHRASE),
    (error) => error.code === "corrupt"
  );
});
