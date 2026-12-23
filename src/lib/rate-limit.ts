import { NextResponse } from "next/server";

/**
 * In-memory fixed-window rate limiter (per process, cached on globalThis so
 * it survives dev hot reloads). Good enough for a single instance — swap the
 * bucket Map for a shared store (e.g. Redis) when scaling horizontally.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __sharezkRateLimitBuckets?: Map<string, Bucket>;
};

function getBuckets(): Map<string, Bucket> {
  if (!globalForRateLimit.__sharezkRateLimitBuckets) {
    globalForRateLimit.__sharezkRateLimitBuckets = new Map();
  }
  return globalForRateLimit.__sharezkRateLimitBuckets;
}

const MAX_TRACKED_BUCKETS = 10_000;

function envNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Create-secret limits, overridable via env. */
export const CREATE_LIMIT_MAX = envNumber(process.env.RATE_LIMIT_MAX, 10);
export const CREATE_LIMIT_WINDOW_MS = envNumber(process.env.RATE_LIMIT_WINDOW_MS, 60_000);

export interface RateLimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

export function checkRateLimit(key: string, max: number, windowMs: number): RateLimitResult {
  const buckets = getBuckets();
  const now = Date.now();

  if (buckets.size > MAX_TRACKED_BUCKETS) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(bucketKey);
      }
    }
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSeconds: 0 };
  }
  if (bucket.count >= max) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  bucket.count += 1;
  return { ok: true, retryAfterSeconds: 0 };
}

/**
 * Number of reverse proxies in front of the app whose `X-Forwarded-For`
 * entries are trusted (`TRUST_PROXY_HOPS`, default 1). With the default, the
 * rightmost entry — the address the closest proxy saw — is used, so entries a
 * client prepends are ignored (proxies that append, e.g. nginx
 * `$proxy_add_x_forwarded_for`, keep client-supplied entries verbatim further
 * left). Raise this for multiple proxy layers; set `0` if the app is exposed
 * directly and the header must be ignored.
 */
function trustProxyHops(): number {
  const parsed = Number(process.env.TRUST_PROXY_HOPS);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 1;
}

/** Best-effort client identification behind a reverse proxy. */
export function getClientKey(request: Request): string {
  const hops = trustProxyHops();
  const forwarded = request.headers.get("x-forwarded-for");
  if (hops > 0 && forwarded) {
    const entries = forwarded
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (entries.length > 0) {
      return entries[Math.max(0, entries.length - hops)];
    }
  }
  return request.headers.get("x-real-ip") ?? "local";
}

export function rateLimitResponse(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    { error: `Too many requests. Try again in ${result.retryAfterSeconds} seconds.` },
    {
      status: 429,
      headers: { "Retry-After": String(result.retryAfterSeconds) },
    },
  );
}
