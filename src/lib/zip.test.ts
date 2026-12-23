import { describe, expect, it } from "vitest";
import { createZip, indexZip } from "@/lib/zip";

describe("createZip / indexZip", () => {
  it("lists the entries of a created archive", async () => {
    const zip = await createZip([
      { name: "hello.txt", bytes: new TextEncoder().encode("hello world") },
      { name: "folder/", bytes: new Uint8Array(0) },
    ]);

    const entries = indexZip(zip);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ name: "hello.txt", size: 11, isDirectory: false });
    expect(entries[0].compressedSize).toBeGreaterThan(0);
    expect(entries[0].compressedSize).toBeLessThanOrEqual(11);
    expect(entries[1]).toMatchObject({ name: "folder/", isDirectory: true, size: 0 });
  });

  it("produces an empty archive without files", async () => {
    const zip = await createZip([]);
    expect(indexZip(zip)).toEqual([]);
  });

  it("compresses repetitive content", async () => {
    if (typeof CompressionStream === "undefined") {
      return;
    }
    const zip = await createZip([{ name: "repeat.txt", bytes: new TextEncoder().encode("a".repeat(4096)) }]);
    const [entry] = indexZip(zip);
    expect(entry.size).toBe(4096);
    expect(entry.compressedSize).toBeLessThan(entry.size);
  });

  it("throws for data that is not a zip archive", () => {
    expect(() => indexZip(new TextEncoder().encode("definitely not a zip"))).toThrow(
      "ZIP end of central directory not found.",
    );
  });
});
