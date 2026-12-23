import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIMITS,
  MAX_LIMIT_BYTES,
  formatMegabytes,
  maxCiphertextLength,
  parseLimits,
} from "@/lib/limits";

describe("parseLimits", () => {
  it("accepts valid whole-byte limits", () => {
    expect(
      parseLimits({ maxFileSizeBytes: 1024 * 1024, maxTotalSizeBytes: 5 * 1024 * 1024 }),
    ).toEqual({ maxFileSizeBytes: 1024 * 1024, maxTotalSizeBytes: 5 * 1024 * 1024 });
  });

  it("rejects invalid input", () => {
    expect(parseLimits(null)).toBeNull();
    expect(parseLimits({ maxFileSizeBytes: 100, maxTotalSizeBytes: 1024 })).toBeNull();
    expect(
      parseLimits({ maxFileSizeBytes: 2 * MAX_LIMIT_BYTES, maxTotalSizeBytes: 2 * MAX_LIMIT_BYTES }),
    ).toBeNull();
    expect(parseLimits({ maxFileSizeBytes: 1024.5, maxTotalSizeBytes: 2048 })).toBeNull();
    expect(parseLimits({ maxFileSizeBytes: 4096, maxTotalSizeBytes: 1024 })).toBeNull();
    expect(parseLimits({ maxFileSizeBytes: "1024", maxTotalSizeBytes: 2048 })).toBeNull();
  });
});

describe("formatMegabytes", () => {
  it("formats whole and fractional megabytes", () => {
    expect(formatMegabytes(10 * 1024 * 1024)).toBe("10 MB");
    expect(formatMegabytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
});

describe("maxCiphertextLength", () => {
  it("budgets base64 expansion plus envelope overhead", () => {
    expect(maxCiphertextLength(DEFAULT_LIMITS)).toBe(
      Math.ceil((DEFAULT_LIMITS.maxTotalSizeBytes * 4) / 3) + 4096,
    );
  });
});
