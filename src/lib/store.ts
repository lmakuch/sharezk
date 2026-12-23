import { createHash, randomBytes } from "node:crypto";
import { Pool } from "pg";
import { DEFAULT_LIMITS, parseLimits, type AppLimits } from "@/lib/limits";

/**
 * Paste store.
 *
 * Uses PostgreSQL when `DATABASE_URL` is set (docker-compose provides it) and
 * falls back to an in-memory Map for local development without a database.
 * The store only ever sees ciphertext, so any key-value backend works.
 *
 * Expired rows are pruned opportunistically on save; the TTL itself is
 * enforced on every read.
 */

if (process.env.VERCEL && !process.env.DATABASE_URL) {
  console.warn(
    "[sharezk] DATABASE_URL is not set: falling back to the in-memory store. On Vercel this breaks secrets across instances — configure PostgreSQL.",
  );
}

export interface CreatePasteInput {
  ciphertext: string;
  kind: "paste" | "file";
  ttlSeconds: number;
  destroyAfterRead: boolean;
  passwordProtected: boolean;
}

export interface CreatedPaste {
  id: string;
  /** Returned exactly once to the creator; only its hash is stored. */
  deleteToken: string;
}

export interface StoredPaste {
  id: string;
  ciphertext: string;
  kind: "paste" | "file";
  passwordProtected: boolean;
  destroyAfterRead: boolean;
}

/** Metadata of a stored paste, without the ciphertext. */
export type PasteMetadata = Omit<StoredPaste, "ciphertext">;

function generateId(): string {
  // 9 random bytes -> 12 base64url characters (~72 bits of entropy).
  return randomBytes(9).toString("base64url");
}

function generateDeleteToken(): string {
  // 18 random bytes -> 24 base64url characters (144 bits).
  return randomBytes(18).toString("base64url");
}

function hashDeleteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// --- PostgreSQL -----------------------------------------------------------

interface PasteRow {
  id: string;
  ciphertext: string;
  kind: string;
  password_protected: boolean;
  destroy_after_read: boolean;
  expires_at: string | number;
}

interface PgState {
  pool: Pool;
  schema: Promise<void>;
}

const globalForStore = globalThis as typeof globalThis & {
  __sharezkPg?: PgState;
  __sharezkMemory?: Map<string, MemoryRow>;
  __sharezkSettings?: Map<string, string>;
};

function getPg(): PgState | null {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return null;
  }
  if (!globalForStore.__sharezkPg) {
    const pool = new Pool({ connectionString, max: 5 });
    globalForStore.__sharezkPg = { pool, schema: ensureSchema(pool) };
  }
  return globalForStore.__sharezkPg;
}

async function ensureSchema(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pastes (
      id TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      kind TEXT NOT NULL,
      password_protected BOOLEAN NOT NULL,
      destroy_after_read BOOLEAN NOT NULL,
      delete_token_hash TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS pastes_expires_at_idx ON pastes (expires_at)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
}

function rowToPaste(row: PasteRow): StoredPaste {
  return {
    id: row.id,
    ciphertext: row.ciphertext,
    kind: row.kind === "file" ? "file" : "paste",
    passwordProtected: row.password_protected,
    destroyAfterRead: row.destroy_after_read,
  };
}

// --- In-memory fallback (dev without DATABASE_URL) --------------------------

interface MemoryRow extends StoredPaste {
  deleteTokenHash: string;
  expiresAt: number;
  createdAt: number;
}

function getMemoryStore(): Map<string, MemoryRow> {
  if (!globalForStore.__sharezkMemory) {
    globalForStore.__sharezkMemory = new Map();
  }
  return globalForStore.__sharezkMemory;
}

function pruneMemory(store: Map<string, MemoryRow>, now: number): number {
  let removed = 0;
  for (const [id, row] of store) {
    if (row.expiresAt <= now) {
      store.delete(id);
      removed += 1;
    }
  }
  return removed;
}

// --- Public API -------------------------------------------------------------

export async function savePaste(input: CreatePasteInput): Promise<CreatedPaste> {
  const id = generateId();
  const deleteToken = generateDeleteToken();
  const deleteTokenHash = hashDeleteToken(deleteToken);
  const now = Date.now();
  const expiresAt = now + input.ttlSeconds * 1000;

  const pg = getPg();
  if (pg) {
    await pg.schema;
    await pg.pool.query(
      `INSERT INTO pastes
         (id, ciphertext, kind, password_protected, destroy_after_read, delete_token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        input.ciphertext,
        input.kind,
        input.passwordProtected,
        input.destroyAfterRead,
        deleteTokenHash,
        now,
        expiresAt,
      ],
    );
    // Opportunistic cleanup of expired rows.
    await pg.pool.query("DELETE FROM pastes WHERE expires_at <= $1", [now]).catch(() => {});
    return { id, deleteToken };
  }

  const store = getMemoryStore();
  pruneMemory(store, now);
  store.set(id, {
    id,
    ciphertext: input.ciphertext,
    kind: input.kind,
    passwordProtected: input.passwordProtected,
    destroyAfterRead: input.destroyAfterRead,
    deleteTokenHash,
    expiresAt,
    createdAt: now,
  });
  return { id, deleteToken };
}

/**
 * Returns the paste and enforces burn-after-read: when the paste is marked
 * `destroyAfterRead` it is removed atomically by this call.
 */
export async function consumePaste(id: string): Promise<StoredPaste | null> {
  const now = Date.now();

  const pg = getPg();
  if (pg) {
    await pg.schema;

    const burned = await pg.pool.query(
      `DELETE FROM pastes
       WHERE id = $1 AND destroy_after_read = true AND expires_at > $2
       RETURNING id, ciphertext, kind, password_protected, destroy_after_read`,
      [id, now],
    );
    if (burned.rows.length > 0) {
      return rowToPaste(burned.rows[0] as PasteRow);
    }

    const remaining = await pg.pool.query(
      `SELECT id, ciphertext, kind, password_protected, destroy_after_read, expires_at
       FROM pastes WHERE id = $1`,
      [id],
    );
    const row = remaining.rows[0] as PasteRow | undefined;
    if (!row) {
      return null;
    }
    if (Number(row.expires_at) <= now) {
      await pg.pool.query("DELETE FROM pastes WHERE id = $1", [id]).catch(() => {});
      return null;
    }
    return rowToPaste(row);
  }

  const store = getMemoryStore();
  const row = store.get(id);
  if (!row) {
    return null;
  }
  if (row.expiresAt <= now) {
    store.delete(id);
    return null;
  }
  if (row.destroyAfterRead) {
    store.delete(id);
  }
  return {
    id: row.id,
    ciphertext: row.ciphertext,
    kind: row.kind,
    passwordProtected: row.passwordProtected,
    destroyAfterRead: row.destroyAfterRead,
  };
}

/**
 * Returns paste metadata without consuming the paste — the viewer uses it to
 * ask for confirmation before a burn-after-read secret is destroyed on read.
 */
export async function peekPaste(id: string): Promise<PasteMetadata | null> {
  const now = Date.now();

  const pg = getPg();
  if (pg) {
    await pg.schema;
    const result = await pg.pool.query(
      `SELECT id, kind, password_protected, destroy_after_read, expires_at
       FROM pastes WHERE id = $1`,
      [id],
    );
    const row = result.rows[0] as PasteRow | undefined;
    if (!row) {
      return null;
    }
    if (Number(row.expires_at) <= now) {
      await pg.pool.query("DELETE FROM pastes WHERE id = $1", [id]).catch(() => {});
      return null;
    }
    return {
      id: row.id,
      kind: row.kind === "file" ? "file" : "paste",
      passwordProtected: row.password_protected,
      destroyAfterRead: row.destroy_after_read,
    };
  }

  const store = getMemoryStore();
  const row = store.get(id);
  if (!row) {
    return null;
  }
  if (row.expiresAt <= now) {
    store.delete(id);
    return null;
  }
  return {
    id: row.id,
    kind: row.kind,
    passwordProtected: row.passwordProtected,
    destroyAfterRead: row.destroyAfterRead,
  };
}

/** Deletes a paste when the delete token matches. Returns `true` when removed. */
export async function deletePaste(id: string, deleteToken: string): Promise<boolean> {
  const deleteTokenHash = hashDeleteToken(deleteToken);

  const pg = getPg();
  if (pg) {
    await pg.schema;
    const result = await pg.pool.query(
      "DELETE FROM pastes WHERE id = $1 AND delete_token_hash = $2",
      [id, deleteTokenHash],
    );
    return (result.rowCount ?? 0) > 0;
  }

  const store = getMemoryStore();
  const row = store.get(id);
  if (!row || row.deleteTokenHash !== deleteTokenHash) {
    return false;
  }
  store.delete(id);
  return true;
}

// --- Admin ------------------------------------------------------------------

export interface AdminPaste {
  id: string;
  kind: "paste" | "file";
  passwordProtected: boolean;
  destroyAfterRead: boolean;
  createdAt: number;
  expiresAt: number;
  /** Ciphertext size in bytes — approximates the content size (plus ~28 B IV/GCM tag). */
  size: number;
}

/** Lists metadata of all stored secrets (including expired rows), newest first. */
export async function listPastes(): Promise<AdminPaste[]> {
  const pg = getPg();
  if (pg) {
    await pg.schema;
    const result = await pg.pool.query(
      `SELECT id, kind, password_protected, destroy_after_read, created_at, expires_at,
              LENGTH(ciphertext) AS ciphertext_length
       FROM pastes ORDER BY created_at DESC`,
    );
    return result.rows.map((row) => ({
      id: row.id as string,
      kind: row.kind === "file" ? ("file" as const) : ("paste" as const),
      passwordProtected: row.password_protected as boolean,
      destroyAfterRead: row.destroy_after_read as boolean,
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      size: Math.floor((Number(row.ciphertext_length) * 3) / 4),
    }));
  }

  return Array.from(getMemoryStore().values())
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      passwordProtected: row.passwordProtected,
      destroyAfterRead: row.destroyAfterRead,
      createdAt: row.createdAt ?? row.expiresAt,
      expiresAt: row.expiresAt,
      size: Math.floor((row.ciphertext.length * 3) / 4),
    }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Deletes a paste by id without a delete token (admin action). */
export async function deletePasteById(id: string): Promise<boolean> {
  const pg = getPg();
  if (pg) {
    await pg.schema;
    const result = await pg.pool.query("DELETE FROM pastes WHERE id = $1", [id]);
    return (result.rowCount ?? 0) > 0;
  }
  return getMemoryStore().delete(id);
}

/** Removes all expired rows and returns how many were deleted. */
export async function pruneExpiredPastes(): Promise<number> {
  const now = Date.now();

  const pg = getPg();
  if (pg) {
    await pg.schema;
    const result = await pg.pool.query("DELETE FROM pastes WHERE expires_at <= $1", [now]);
    return result.rowCount ?? 0;
  }

  return pruneMemory(getMemoryStore(), now);
}

/** Which backend the store currently uses (shown in the admin panel). */
export function getStorageKind(): "postgres" | "memory" {
  return process.env.DATABASE_URL ? "postgres" : "memory";
}

// --- Settings ---------------------------------------------------------------

const LIMITS_KEY = "limits";

function getMemorySettings(): Map<string, string> {
  if (!globalForStore.__sharezkSettings) {
    globalForStore.__sharezkSettings = new Map();
  }
  return globalForStore.__sharezkSettings;
}

function parseStoredLimits(raw: string | undefined): AppLimits {
  if (!raw) {
    return DEFAULT_LIMITS;
  }
  try {
    return parseLimits(JSON.parse(raw)) ?? DEFAULT_LIMITS;
  } catch {
    return DEFAULT_LIMITS;
  }
}

/** Effective upload limits (admin-editable; defaults from `src/lib/limits.ts`). */
export async function getLimits(): Promise<AppLimits> {
  const pg = getPg();
  if (pg) {
    await pg.schema;
    const result = await pg.pool.query("SELECT value FROM settings WHERE key = $1", [LIMITS_KEY]);
    const raw = (result.rows[0] as { value?: string } | undefined)?.value;
    return parseStoredLimits(raw);
  }
  return parseStoredLimits(getMemorySettings().get(LIMITS_KEY));
}

/** Persists new upload limits; expects already-validated input. */
export async function setLimits(limits: AppLimits): Promise<AppLimits> {
  const value = JSON.stringify(limits);
  const pg = getPg();
  if (pg) {
    await pg.schema;
    await pg.pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [LIMITS_KEY, value],
    );
    return limits;
  }
  getMemorySettings().set(LIMITS_KEY, value);
  return limits;
}
