import { describe, expect, it } from "vitest";
import {
  CryptoError,
  decryptJson,
  deriveKey,
  encryptJson,
  randomSalt,
} from "../src/crypto";

const ITERATIONS = 1_000;

describe("crypto", () => {
  it("round-trips JSON with a derived key", async () => {
    const key = await deriveKey("correct horse battery staple", randomSalt(), ITERATIONS);
    const payload = await encryptJson(key, { name: "林禾", score: 92 }, "record:profile");
    await expect(decryptJson(key, payload, "record:profile")).resolves.toEqual({
      name: "林禾",
      score: 92,
    });
  });

  it("rejects the wrong passphrase", async () => {
    const salt = randomSalt();
    const key = await deriveKey("correct horse battery staple", salt, ITERATIONS);
    const wrong = await deriveKey("wrong passphrase", salt, ITERATIONS);
    const payload = await encryptJson(key, { ok: true });
    await expect(decryptJson(wrong, payload)).rejects.toBeInstanceOf(CryptoError);
  });

  it("rejects tampered ciphertext", async () => {
    const key = await deriveKey("correct horse battery staple", randomSalt(), ITERATIONS);
    const payload = await encryptJson(key, { ok: true });
    const bytes = Uint8Array.from(atob(payload.data), (char) => char.charCodeAt(0));
    bytes[0] = bytes[0]! ^ 0xff;
    const tampered = { ...payload, data: btoa(String.fromCharCode(...bytes)) };
    await expect(decryptJson(key, tampered)).rejects.toBeInstanceOf(CryptoError);
  });

  it("binds associated data", async () => {
    const key = await deriveKey("correct horse battery staple", randomSalt(), ITERATIONS);
    const payload = await encryptJson(key, { ok: true }, "record:a");
    await expect(decryptJson(key, payload, "record:b")).rejects.toBeInstanceOf(CryptoError);
  });
});
