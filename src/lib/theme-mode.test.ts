import { describe, expect, it } from "vitest";
import { DEFAULT_THEME_MODE, parseThemeMode } from "@/lib/theme-mode";

describe("parseThemeMode", () => {
  it("accepts light and dark", () => {
    expect(parseThemeMode("light")).toBe("light");
    expect(parseThemeMode("dark")).toBe("dark");
  });

  it("rejects everything else", () => {
    expect(parseThemeMode("system")).toBeNull();
    expect(parseThemeMode("")).toBeNull();
    expect(parseThemeMode(null)).toBeNull();
    expect(parseThemeMode(undefined)).toBeNull();
    expect(parseThemeMode(1)).toBeNull();
    expect(parseThemeMode({ defaultTheme: "dark" })).toBeNull();
  });
});

describe("DEFAULT_THEME_MODE", () => {
  it("defaults to light until an admin configures another theme", () => {
    expect(DEFAULT_THEME_MODE).toBe("light");
  });
});