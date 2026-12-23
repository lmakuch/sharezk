import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, getClientKey, rateLimitResponse } from "@/lib/rate-limit";

function requestWithHeaders(headers: Record<string, string>): Request {
  return new Request("http://localhost/api/pastes", { headers });
}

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

describe("getClientKey", () => {
  afterEach(() => {
    delete process.env.TRUST_PROXY_HOPS;
  });

  it("uses the rightmost X-Forwarded-For entry (proxy-appended address)", () => {
    const request = requestWithHeaders({
      "x-forwarded-for": "1.1.1.1, 2.2.2.2, 203.0.113.7",
    });
    expect(getClientKey(request)).toBe("203.0.113.7");
  });

  it("ignores client-prepended entries", () => {
    const first = requestWithHeaders({ "x-forwarded-for": "10.0.0.1, 203.0.113.7" });
    const second = requestWithHeaders({ "x-forwarded-for": "10.0.0.2, 203.0.113.7" });
    expect(getClientKey(first)).toBe("203.0.113.7");
    expect(getClientKey(second)).toBe("203.0.113.7");
  });

  it("honours TRUST_PROXY_HOPS for multiple proxy layers", () => {
    process.env.TRUST_PROXY_HOPS = "2";
    const request = requestWithHeaders({
      "x-forwarded-for": "203.0.113.7, 198.51.100.2",
    });
    expect(getClientKey(request)).toBe("203.0.113.7");
  });

  it("ignores X-Forwarded-For when TRUST_PROXY_HOPS=0", () => {
    process.env.TRUST_PROXY_HOPS = "0";
    const request = requestWithHeaders({
      "x-forwarded-for": "203.0.113.7",
      "x-real-ip": "198.51.100.9",
    });
    expect(getClientKey(request)).toBe("198.51.100.9");
  });

  it("falls back to x-real-ip and then to local", () => {
    expect(getClientKey(requestWithHeaders({ "x-real-ip": "198.51.100.9" }))).toBe(
      "198.51.100.9",
    );
    expect(getClientKey(requestWithHeaders({}))).toBe("local");
  });
});
