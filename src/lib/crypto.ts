/**
 * Client-side crypto helpers for the zero-knowledge flow.
 *
 * - Content is encrypted with AES-GCM-256 in the browser.
 * - Without a password: a random key is generated, exported into the URL
 *   fragment (`#k=<base64url>`) and never sent to the server.
 * - With a password: the key is derived from the password and a random salt
 *   via PBKDF2; only the salt lives in the URL fragment (`#s=<base64url>`).
 *
 * Ciphertext format: 12-byte IV followed by the AES-GCM ciphertext.
 */

const PBKDF2_ITERATIONS = 600_000;
const GCM_IV_LENGTH = 12;
const KEY_LENGTH = 256;

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function generateKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: KEY_LENGTH }, true, [
    "encrypt",
    "decrypt",
  ]);
}

export async function exportKey(key: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", key);
  return encodeBase64Url(new Uint8Array(raw));
}

export async function importKey(encoded: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", decodeBase64Url(encoded), { name: "AES-GCM" }, false, [
    "decrypt",
  ]);
}

export function generateSalt(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveKey(password: string, salt: string): Promise<CryptoKey> {
  const passwordMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: decodeBase64Url(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    passwordMaterial,
    { name: "AES-GCM", length: KEY_LENGTH },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptBytes(
  plain: Uint8Array<ArrayBuffer>,
  key: CryptoKey,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(GCM_IV_LENGTH));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain),
  );
  const payload = new Uint8Array(iv.length + ciphertext.length);
  payload.set(iv);
  payload.set(ciphertext, iv.length);
  return payload;
}

export async function decryptBytes(
  payload: Uint8Array<ArrayBuffer>,
  key: CryptoKey,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = payload.slice(0, GCM_IV_LENGTH);
  const ciphertext = payload.slice(GCM_IV_LENGTH);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext));
}
