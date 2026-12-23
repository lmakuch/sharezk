import { describe, expect, it } from "vitest";
import {
  extractKey,
  extractSalt,
  normalizeFragmentInput,
  parseFragment,
  parseLinkFragment,
} from "@/lib/link-fragment";

describe("parseFragment", () => {
  it("extracts bare keys and s= salts", () => {
    expect(parseFragment("KEY_123-abc")).toEqual({ salt: null, key: "KEY_123-abc" });
    expect(parseFragment("k=KEY_123")).toEqual({ salt: null, key: "KEY_123" });
    expect(parseFragment("s=SALT_123")).toEqual({ salt: "SALT_123", key: null });
    expect(parseFragment("")).toEqual({ salt: null, key: null });
  });
});

describe("parseLinkFragment", () => {
  it("accepts full links, fragments and raw values", () => {
    expect(parseLinkFragment("https://sharezk.example/p/abcdefghijkl#KEY_123")).toEqual({
      salt: null,
      key: "KEY_123",
    });
    expect(parseLinkFragment("  #s=SALT_123  ")).toEqual({ salt: "SALT_123", key: null });
    expect(normalizeFragmentInput("https://example.com/p/x#part")).toBe("part");
    expect(normalizeFragmentInput("")).toBe("");
  });
});

describe("extractKey and extractSalt", () => {
  it("extracts keys from pasted links and fragments", () => {
    expect(extractKey("https://example.com/p/x#KEY_123")).toBe("KEY_123");
    expect(extractKey("k=KEY_123")).toBe("KEY_123");
    expect(extractKey("KEY_123")).toBe("KEY_123");
    expect(extractKey("s=SALT_123")).toBeNull();
    expect(extractKey("not a key")).toBeNull();
    expect(extractKey("")).toBeNull();
  });

  it("extracts salts from pasted links, s= fragments and bare values", () => {
    expect(extractSalt("https://example.com/p/x#s=SALT_123")).toBe("SALT_123");
    expect(extractSalt("s=SALT_123")).toBe("SALT_123");
    expect(extractSalt("SALT_123")).toBe("SALT_123");
    expect(extractSalt("not a salt")).toBeNull();
    expect(extractSalt("")).toBeNull();
  });
});