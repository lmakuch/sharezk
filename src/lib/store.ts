import { createHash, randomBytes } from "node:crypto";
import { Pool } from "pg";
import { DEFAULT_LIMITS, parseLimits, type AppLimits } from "@/lib/limits";
import { DEFAULT_THEME_MODE, parseThemeMode, type ThemeMode } from "@/lib/theme-mode";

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
  /** Delete after this many views. `destroyAfterRead` wins and caps it at 1. */
  maxViews?: number | null;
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
  /** For peek/list: the next read destroys the secret. For consume: this read destroyed it. */
  destroyAfterRead: boolean;
  /** Remaining allowed views (`null` = unlimited, `0` = consumed by this read). */
  maxViews: number | null;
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
  max_views: number | null;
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
      max_views INTEGER,
      delete_token_hash TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL
    )
  `);
  await pool.query("ALTER TABLE pastes ADD COLUMN IF NOT EXISTS max_views INTEGER");
  await pool.query("CREATE INDEX IF NOT EXISTS pastes_expires_at_idx ON pastes (expires_at)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
}

function effectiveMaxViews(row: {
  max_views?: number | null;
  destroy_after_read: boolean;
}): number | null {
  if (row.max_views !== null && row.max_views !== undefined) {
    return Number(row.max_views);
  }
  // Legacy rows: a plain burn-after-read flag means exactly one view.
  return row.destroy_after_read ? 1 : null;
}

function rowToPaste(row: PasteRow): StoredPaste {
  const maxViews = effectiveMaxViews(row);
  return {
    id: row.id,
    ciphertext: row.ciphertext,
    kind: row.kind === "file" ? "file" : "paste",
    passwordProtected: row.password_protected,
    destroyAfterRead: maxViews === 1,
    maxViews,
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
  const requestedMaxViews =
    typeof input.maxViews === "number" && Number.isInteger(input.maxViews) && input.maxViews >= 1
      ? input.maxViews
      : null;
  const maxViews = input.destroyAfterRead ? 1 : requestedMaxViews;
  const destroyAfterRead = maxViews === 1;

  const pg = getPg();
  if (pg) {
    await pg.schema;
    await pg.pool.query(
      `INSERT INTO pastes
         (id, ciphertext, kind, password_protected, destroy_after_read, max_views, delete_token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        input.ciphertext,
        input.kind,
        input.passwordProtected,
        destroyAfterRead,
        maxViews,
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
    destroyAfterRead,
    maxViews,
    deleteTokenHash,
    expiresAt,
    createdAt: now,
  });
  return { id, deleteToken };
}

/**
 * Returns the paste and enforces the view limit: the last allowed view
 * deletes the secret atomically, earlier views decrement the counter.
 */
export async function consumePaste(id: string): Promise<StoredPaste | null> {
  const now = Date.now();

  const pg = getPg();
  if (pg) {
    await pg.schema;

    const last = await pg.pool.query(
      `DELETE FROM pastes
       WHERE id = $1 AND expires_at > $2
         AND COALESCE(max_views, CASE WHEN destroy_after_read THEN 1 ELSE NULL END) = 1
       RETURNING id, ciphertext, kind, password_protected, destroy_after_read, max_views`,
      [id, now],
    );
    if (last.rows.length > 0) {
      return { ...rowToPaste(last.rows[0] as PasteRow), destroyAfterRead: true, maxViews: 0 };
    }

    const decremented = await pg.pool.query(
      `UPDATE pastes
       SET max_views = max_views - 1
       WHERE id = $1 AND expires_at > $2 AND max_views > 1
       RETURNING id, ciphertext, kind, password_protected, destroy_after_read, max_views`,
      [id, now],
    );
    if (decremented.rows.length > 0) {
      return { ...rowToPaste(decremented.rows[0] as PasteRow), destroyAfterRead: false };
    }

    const remaining = await pg.pool.query(
      `SELECT id, ciphertext, kind, password_protected, destroy_after_read, max_views, expires_at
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
    const paste = rowToPaste(row);
    if (paste.maxViews !== null) {
      // A concurrent request consumed the remaining views.
      return null;
    }
    return { ...paste, destroyAfterRead: false };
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
  const limit = row.maxViews ?? (row.destroyAfterRead ? 1 : null);
  const base = {
    id: row.id,
    ciphertext: row.ciphertext,
    kind: row.kind,
    passwordProtected: row.passwordProtected,
  };
  if (limit === null) {
    return { ...base, destroyAfterRead: false, maxViews: null };
  }
  if (limit <= 1) {
    store.delete(id);
    return { ...base, destroyAfterRead: true, maxViews: 0 };
  }
  row.maxViews = limit - 1;
  return { ...base, destroyAfterRead: false, maxViews: limit - 1 };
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
      `SELECT id, kind, password_protected, destroy_after_read, max_views, expires_at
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
    const maxViews = effectiveMaxViews(row);
    return {
      id: row.id,
      kind: row.kind === "file" ? "file" : "paste",
      passwordProtected: row.password_protected,
      destroyAfterRead: maxViews === 1,
      maxViews,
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
  const maxViews = row.maxViews ?? (row.destroyAfterRead ? 1 : null);
  return {
    id: row.id,
    kind: row.kind,
    passwordProtected: row.passwordProtected,
    destroyAfterRead: maxViews === 1,
    maxViews,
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
  /** Remaining allowed views (`null` = unlimited). */
  maxViews: number | null;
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
      `SELECT id, kind, password_protected, destroy_after_read, max_views, created_at, expires_at,
              LENGTH(ciphertext) AS ciphertext_length
       FROM pastes ORDER BY created_at DESC`,
    );
    return result.rows.map((row) => {
      const maxViews = effectiveMaxViews({
        max_views: row.max_views as number | null,
        destroy_after_read: row.destroy_after_read as boolean,
      });
      return {
        id: row.id as string,
        kind: row.kind === "file" ? ("file" as const) : ("paste" as const),
        passwordProtected: row.password_protected as boolean,
        destroyAfterRead: maxViews === 1,
        maxViews,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
        size: Math.floor((Number(row.ciphertext_length) * 3) / 4),
      };
    });
  }

  return Array.from(getMemoryStore().values())
    .map((row) => {
      const maxViews = row.maxViews ?? (row.destroyAfterRead ? 1 : null);
      return {
        id: row.id,
        kind: row.kind,
        passwordProtected: row.passwordProtected,
        destroyAfterRead: maxViews === 1,
        maxViews,
        createdAt: row.createdAt ?? row.expiresAt,
        expiresAt: row.expiresAt,
        size: Math.floor((row.ciphertext.length * 3) / 4),
      };
    })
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
const THEME_DEFAULT_KEY = "default-theme";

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

function parseStoredTheme(raw: string | undefined): ThemeMode {
  return parseThemeMode(raw) ?? DEFAULT_THEME_MODE;
}

/** Deployment-wide default theme (admin-editable via /api/admin/theme). */
export async function getDefaultTheme(): Promise<ThemeMode> {
  const pg = getPg();
  if (pg) {
    await pg.schema;
    const result = await pg.pool.query("SELECT value FROM settings WHERE key = $1", [
      THEME_DEFAULT_KEY,
    ]);
    const raw = (result.rows[0] as { value?: string } | undefined)?.value;
    return parseStoredTheme(raw);
  }
  return parseStoredTheme(getMemorySettings().get(THEME_DEFAULT_KEY));
}

/** Persists the default theme; expects already-validated input. */
export async function setDefaultTheme(theme: ThemeMode): Promise<ThemeMode> {
  const pg = getPg();
  if (pg) {
    await pg.schema;
    await pg.pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [THEME_DEFAULT_KEY, theme],
    );
    return theme;
  }
  getMemorySettings().set(THEME_DEFAULT_KEY, theme);
  return theme;
}
