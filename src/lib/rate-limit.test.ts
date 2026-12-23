import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

afterEach(() => {
  vi.useRealTimers();
});

describe("checkRateLimit", () => {
  it("allows up to the limit and then blocks with a retry hint", () => {
    const key = `test-${crypto.randomUUID()}`;
    expect(checkRateLimit(key, 2, 60_000).ok).toBe(true);
    expect(checkRateLimit(key, 2, 60_000).ok).toBe(true);
    const blocked = checkRateLimit(key, 2, 60_000);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("counts keys independently", () => {
    const keyA = `test-${crypto.randomUUID()}`;
    const keyB = `test-${crypto.randomUUID()}`;
    checkRateLimit(keyA, 1, 60_000);
    expect(checkRateLimit(keyA, 1, 60_000).ok).toBe(false);
    expect(checkRateLimit(keyB, 1, 60_000).ok).toBe(true);
  });

  it("starts a fresh window after it elapses", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const key = `test-${crypto.randomUUID()}`;
    expect(checkRateLimit(key, 1, 60_000).ok).toBe(true);
    expect(checkRateLimit(key, 1, 60_000).ok).toBe(false);
    vi.advanceTimersByTime(60_001);
    expect(checkRateLimit(key, 1, 60_000).ok).toBe(true);
  });
});

describe("rateLimitResponse", () => {
  it("returns HTTP 429 with a Retry-After header", () => {
    const response = rateLimitResponse({ ok: false, retryAfterSeconds: 42 });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
  });
});
