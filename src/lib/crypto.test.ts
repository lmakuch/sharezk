import { describe, expect, it } from "vitest";
import {
  decodeBase64Url,
  decryptBytes,
  deriveKey,
  encodeBase64Url,
  encryptBytes,
  exportKey,
  generateKey,
  generateSalt,
  importKey,
} from "@/lib/crypto";

const text = (value: string) => new TextEncoder().encode(value);

describe("base64url", () => {
  it("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 62, 63, 250, 251, 252, 253, 254, 255]);
    const encoded = encodeBase64Url(bytes);
    expect(Array.from(decodeBase64Url(encoded))).toEqual(Array.from(bytes));
  });

  it("uses the url-safe alphabet and strips padding", () => {
    expect(encodeBase64Url(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe("-__-");
    expect(encodeBase64Url(new Uint8Array(32))).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("AES-GCM", () => {
  it("decrypts what was encrypted with the same exported key", async () => {
    const key = await generateKey();
    const encoded = await exportKey(key);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const imported = await importKey(encoded);
    const payload = await encryptBytes(text("hello sharezk"), key);
    expect(payload.byteLength).toBe(text("hello sharezk").byteLength + 12 + 16);

    const decrypted = await decryptBytes(payload, imported);
    expect(new TextDecoder().decode(decrypted)).toBe("hello sharezk");
  });

  it("rejects ciphertext from a different key", async () => {
    const key = await generateKey();
    const other = await generateKey();
    const payload = await encryptBytes(text("secret"), key);
    await expect(decryptBytes(payload, other)).rejects.toThrow();
  });

  it("rejects tampered ciphertext", async () => {
    const key = await generateKey();
    const payload = await encryptBytes(text("secret"), key);
    payload[payload.byteLength - 1] ^= 0xff;
    await expect(decryptBytes(payload, key)).rejects.toThrow();
  });
});

describe("PBKDF2 key derivation", () => {
  it("derives the same key for the same password and salt", async () => {
    const salt = generateSalt();
    expect(salt).toMatch(/^[A-Za-z0-9_-]{22}$/);

    const keyA = await deriveKey("correct horse battery staple", salt);
    const keyB = await deriveKey("correct horse battery staple", salt);
    const payload = await encryptBytes(text("pw-protected"), keyA);

    const decrypted = await decryptBytes(payload, keyB);
    expect(new TextDecoder().decode(decrypted)).toBe("pw-protected");
  });

  it("derives a different key for a different password", async () => {
    const salt = generateSalt();
    const keyA = await deriveKey("password-one", salt);
    const keyB = await deriveKey("password-two", salt);
    const payload = await encryptBytes(text("pw-protected"), keyA);
    await expect(decryptBytes(payload, keyB)).rejects.toThrow();
  });

  it("derives a different key for a different salt", async () => {
    const keyA = await deriveKey("same-password", generateSalt());
    const keyB = await deriveKey("same-password", generateSalt());
    const payload = await encryptBytes(text("pw-protected"), keyA);
    await expect(decryptBytes(payload, keyB)).rejects.toThrow();
  });
});
