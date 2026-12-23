/**
 * Share-link fragments: `#<base64url>` (or legacy `#k=<base64url>`) for random
 * keys and `#s=<base64url>` for password salts. These helpers let the viewer
 * accept a pasted full link, a bare fragment or just the missing value.
 */

export interface LinkFragment {
  /** Password salt from `s=` (`null` when absent). */
  salt: string | null;
  /** Decryption key from `k=` or a bare fragment (`null` when absent). */
  key: string | null;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

function normalizeValue(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const stripped = value.replace(/=+$/, "");
  return BASE64URL.test(stripped) ? stripped : null;
}

/** Extracts the fragment from a pasted full link or a bare fragment input. */
export function normalizeFragmentInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return "";
  }
  const hashIndex = trimmed.indexOf("#");
  const fragment = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : trimmed;
  return fragment.trim().replace(/^#+/, "");
}

/** Parses an already-extracted fragment (`s=<salt>`, `k=<key>` or bare key). */
export function parseFragment(raw: string): LinkFragment {
  const fragment = raw.trim().replace(/^#+/, "");
  if (!fragment) {
    return { salt: null, key: null };
  }
  const params = new URLSearchParams(fragment);
  const salt = params.get("s") || null;
  const key = params.get("k") || (salt ? null : fragment);
  return { salt, key };
}

/** Parses a pasted full link, link fragment or raw value into its key/salt parts. */
export function parseLinkFragment(input: string): LinkFragment {
  return parseFragment(normalizeFragmentInput(input));
}

/** Extracts the decryption key from a pasted link/fragment. */
export function extractKey(input: string): string | null {
  return normalizeValue(parseLinkFragment(input).key);
}

/** Extracts the password salt from a pasted link, `s=<salt>` or bare salt. */
export function extractSalt(input: string): string | null {
  const parsed = parseLinkFragment(input);
  return normalizeValue(parsed.salt ?? parsed.key);
}