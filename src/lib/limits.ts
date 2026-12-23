/**
 * Shared upload size limits. The effective values live in the store
 * (admin-editable via /api/admin/limits) and are exposed publicly through
 * /api/config so the create form can validate before encrypting.
 */

export interface AppLimits {
  /** Maximum size of a single file in bytes. */
  maxFileSizeBytes: number;
  /** Maximum combined size of all files in one secret, in bytes. */
  maxTotalSizeBytes: number;
}

export const MIN_LIMIT_BYTES = 1024; // 1 KB
export const MAX_LIMIT_BYTES = 100 * 1024 * 1024; // 100 MB

export const DEFAULT_LIMITS: AppLimits = {
  maxFileSizeBytes: 10 * 1024 * 1024,
  maxTotalSizeBytes: 25 * 1024 * 1024,
};

/** Formats a byte limit as "10 MB" or "1.5 MB". */
export function formatMegabytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`;
}

/** Validates limits from an untrusted source. Returns `null` when invalid. */
export function parseLimits(value: unknown): AppLimits | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { maxFileSizeBytes, maxTotalSizeBytes } = value as Record<string, unknown>;
  if (typeof maxFileSizeBytes !== "number" || typeof maxTotalSizeBytes !== "number") {
    return null;
  }
  if (!Number.isInteger(maxFileSizeBytes) || !Number.isInteger(maxTotalSizeBytes)) {
    return null;
  }
  if (maxFileSizeBytes < MIN_LIMIT_BYTES || maxFileSizeBytes > MAX_LIMIT_BYTES) {
    return null;
  }
  if (maxTotalSizeBytes < maxFileSizeBytes || maxTotalSizeBytes > MAX_LIMIT_BYTES) {
    return null;
  }
  return { maxFileSizeBytes, maxTotalSizeBytes };
}

/**
 * Maximum accepted ciphertext length for a given total limit: base64url
 * expands by 4/3, plus a small allowance for the bundle/paste envelope.
 */
export function maxCiphertextLength(limits: AppLimits): number {
  return Math.ceil((limits.maxTotalSizeBytes * 4) / 3) + 4096;
}
