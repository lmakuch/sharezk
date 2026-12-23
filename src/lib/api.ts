export type SecretKind = "paste" | "file";

export interface CreateSecretPayload {
  /** Base64url encoded IV + AES-GCM ciphertext. The server never sees plaintext. */
  ciphertext: string;
  kind: SecretKind;
  ttlSeconds: number;
  destroyAfterRead: boolean;
  passwordProtected: boolean;
  /** Delete after this many views (ignored when `destroyAfterRead` is set). */
  maxViews?: number | null;
}

export interface CreatedSecretResponse {
  id: string;
  /** Returned once to the creator — required to revoke the secret early. */
  deleteToken: string;
}

export interface SecretResponse {
  ciphertext: string;
  kind: SecretKind;
  passwordProtected: boolean;
  /** `true` when this read consumed the last allowed view and destroyed the secret. */
  destroyedAfterRead: boolean;
  /** Views left after this read (`null` = unlimited, `0` = destroyed by this read). */
  remainingViews: number | null;
}

/** Non-destructive metadata returned by the peek lookup. */
export interface SecretMetadata {
  kind: SecretKind;
  passwordProtected: boolean;
  destroyAfterRead: boolean;
  /** Remaining allowed views (`null` = unlimited). */
  maxViews: number | null;
}

export async function readErrorDetail(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : null;
  } catch {
    return null;
  }
}

export async function createSecret(payload: CreateSecretPayload): Promise<CreatedSecretResponse> {
  const response = await fetch("/api/pastes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(
      detail ??
        (response.status === 413
          ? "The secret is too large for this deployment."
          : `Creating the secret failed with status ${response.status}.`),
    );
  }
  return (await response.json()) as CreatedSecretResponse;
}

/** Revokes a secret early. Returns `false` when it is already gone. */
export async function deleteSecret(id: string, deleteToken: string): Promise<boolean> {
  const response = await fetch(`/api/pastes/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-delete-token": deleteToken },
  });
  if (response.status === 204) {
    return true;
  }
  if (response.status === 404) {
    return false;
  }
  throw new Error(
    (await readErrorDetail(response)) ?? `Deleting the secret failed with status ${response.status}.`,
  );
}

async function requestSecret(id: string): Promise<SecretResponse | null> {
  const response = await fetch(`/api/pastes/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(
      (await readErrorDetail(response)) ?? `Loading the secret failed with status ${response.status}.`,
    );
  }
  return (await response.json()) as SecretResponse;
}

/** Per page session cache, keyed by secret id (in-flight or resolved promise). */
const secretCache = new Map<string, Promise<SecretResponse | null>>();

/**
 * Returns `null` when the secret does not exist (anymore).
 *
 * Requests are deduplicated per page session. Burn-after-read secrets are
 * deleted server-side on the first GET, so React Strict Mode's double-invoked
 * effects (dev) or a component remount must not trigger a second request —
 * the second one would see a 404 and show the secret as "unavailable" even
 * though the first request already succeeded.
 */
export function fetchSecret(id: string): Promise<SecretResponse | null> {
  const cached = secretCache.get(id);
  if (cached) {
    return cached;
  }
  const request = requestSecret(id).catch((error: unknown) => {
    // Network errors stay retryable — only successful exchanges are cached.
    secretCache.delete(id);
    throw error;
  });
  secretCache.set(id, request);
  return request;
}

async function requestSecretMetadata(id: string): Promise<SecretMetadata | null> {
  const response = await fetch(`/api/pastes/${encodeURIComponent(id)}?peek=1`, {
    cache: "no-store",
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(
      (await readErrorDetail(response)) ??
        `Loading the secret failed with status ${response.status}.`,
    );
  }
  return (await response.json()) as SecretMetadata;
}

/** Per page session cache, keyed by secret id (in-flight or resolved promise). */
const metadataCache = new Map<string, Promise<SecretMetadata | null>>();

/**
 * Non-destructive lookup: whether the secret exists and is burn-after-read,
 * without consuming it. The viewer asks for confirmation before the consuming
 * GET, so a misclick cannot destroy a secret nobody has read yet. Requests are
 * deduplicated per page session like `fetchSecret`.
 */
export function peekSecret(id: string): Promise<SecretMetadata | null> {
  const cached = metadataCache.get(id);
  if (cached) {
    return cached;
  }
  const request = requestSecretMetadata(id).catch((error: unknown) => {
    metadataCache.delete(id);
    throw error;
  });
  metadataCache.set(id, request);
  return request;
}
