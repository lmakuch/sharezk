import { describe, expect, it } from "vitest";
import { packPaste, unpackPaste } from "@/lib/paste-payload";

const utf8 = (value: string) => new TextEncoder().encode(value);

describe("packPaste / unpackPaste", () => {
  it("stores plain text as raw UTF-8 without an envelope", () => {
    const packed = packPaste({ text: "hello\nworld" });
    expect(new TextDecoder().decode(packed)).toBe("hello\nworld");
    expect(unpackPaste(packed)).toEqual({ text: "hello\nworld" });
  });

  it("round-trips markdown pastes through the envelope", () => {
    const packed = packPaste({ text: "# Title\n\n- item", markdown: true });
    const parsed = JSON.parse(new TextDecoder().decode(packed)) as { format?: string };
    expect(parsed.format).toBe("sharezk-paste");
    expect(unpackPaste(packed)).toEqual({ text: "# Title\n\n- item", markdown: true });
  });

  it("handles empty text", () => {
    expect(unpackPaste(packPaste({ text: "" }))).toEqual({ text: "" });
  });

  it("marks source-format pastes and implies the markdown flag", () => {
    const packed = packPaste({ text: "**raw**", source: true });
    expect(unpackPaste(packed)).toEqual({ text: "**raw**", markdown: true, source: true });
  });

  it("keeps markdown pastes without the source flag", () => {
    const packed = packPaste({ text: "# title", markdown: true });
    expect(unpackPaste(packed)).toEqual({ text: "# title", markdown: true });
  });

  it("treats JSON documents without the envelope marker as plain text", () => {
    const raw = '{"text":"looks like an envelope"}';
    expect(unpackPaste(utf8(raw))).toEqual({ text: raw });
  });

  it("accepts an envelope without the markdown flag as plain paste", () => {
    const raw = JSON.stringify({ format: "sharezk-paste", version: 1, text: "legacy" });
    expect(unpackPaste(utf8(raw))).toEqual({ text: "legacy" });
  });

  it("falls back to plain text for invalid JSON", () => {
    expect(unpackPaste(utf8("{not json"))).toEqual({ text: "{not json" });
  });

  it("ignores envelopes with an unknown version", () => {
    const raw = JSON.stringify({ format: "sharezk-paste", version: 2, text: "future" });
    expect(unpackPaste(utf8(raw))).toEqual({ text: raw });
  });
});
