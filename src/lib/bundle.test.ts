import { describe, expect, it } from "vitest";
import { packFiles, unpackFiles } from "@/lib/bundle";

function buildBundle(manifest: unknown, data = ""): Uint8Array<ArrayBuffer> {
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const dataBytes = new TextEncoder().encode(data);
  const payload = new Uint8Array(8 + manifestBytes.byteLength + dataBytes.byteLength);
  payload.set([0x53, 0x5a, 0x4b, 0x31], 0);
  new DataView(payload.buffer).setUint32(4, manifestBytes.byteLength, true);
  payload.set(manifestBytes, 8);
  payload.set(dataBytes, 8 + manifestBytes.byteLength);
  return payload;
}

describe("packFiles / unpackFiles", () => {
  it("round-trips multiple files with their metadata and note", () => {
    const packed = packFiles(
      [
        { name: "notes.txt", type: "text/plain", bytes: new TextEncoder().encode("hello") },
        { name: "data.bin", type: "application/octet-stream", bytes: new Uint8Array([1, 2, 3, 4]) },
      ],
      "for the demo",
    );

    expect(new TextDecoder().decode(packed.slice(0, 4))).toBe("SZK1");

    const unpacked = unpackFiles(packed);
    expect(unpacked.note).toBe("for the demo");
    expect(unpacked.files).toHaveLength(2);
    expect(unpacked.files[0].name).toBe("notes.txt");
    expect(unpacked.files[0].type).toBe("text/plain");
    expect(new TextDecoder().decode(unpacked.files[0].bytes)).toBe("hello");
    expect(unpacked.files[1].name).toBe("data.bin");
    expect(Array.from(unpacked.files[1].bytes)).toEqual([1, 2, 3, 4]);
  });

  it("omits the note when none is given", () => {
    const packed = packFiles([{ name: "a.bin", type: "application/octet-stream", bytes: new Uint8Array([9]) }]);
    expect(unpackFiles(packed).note).toBeUndefined();
  });

  it("supports empty bundles", () => {
    const unpacked = unpackFiles(packFiles([], "empty"));
    expect(unpacked.files).toEqual([]);
    expect(unpacked.note).toBe("empty");
  });

  it("rejects payloads without the SZK1 magic", () => {
    expect(() => unpackFiles(new TextEncoder().encode("not a bundle"))).toThrow(
      "Not a sharezk bundle.",
    );
  });

  it("rejects unsupported bundle versions", () => {
    const manifest = new TextEncoder().encode(JSON.stringify({ version: 2, files: [] }));
    const payload = new Uint8Array(8 + manifest.byteLength);
    payload.set([0x53, 0x5a, 0x4b, 0x31], 0);
    new DataView(payload.buffer).setUint32(4, manifest.byteLength, true);
    payload.set(manifest, 8);
    expect(() => unpackFiles(payload)).toThrow("Unsupported bundle version.");
  });

  describe("manifest sanitisation (attacker-controlled entries)", () => {
    it("forces application/pdf for *.pdf names regardless of the manifest type", () => {
      const payload = buildBundle(
        { version: 1, files: [{ name: "invoice.pdf", type: "text/html", size: 4, offset: 0 }] },
        "html",
      );
      const unpacked = unpackFiles(payload);
      expect(unpacked.files[0].name).toBe("invoice.pdf");
      expect(unpacked.files[0].type).toBe("application/pdf");
    });

    it("normalises valid MIME types and rejects malformed ones", () => {
      const payload = buildBundle(
        {
          version: 1,
          files: [
            { name: "a.txt", type: " TEXT/Plain ", size: 1, offset: 0 },
            { name: "b.bin", type: "not a mime", size: 2, offset: 1 },
          ],
        },
        "abc",
      );
      const unpacked = unpackFiles(payload);
      expect(unpacked.files[0].type).toBe("text/plain");
      expect(unpacked.files[1].type).toBe("application/octet-stream");
    });

    it("defaults non-string names and types", () => {
      const payload = buildBundle(
        { version: 1, files: [{ name: 123, type: 42, size: 5, offset: 0 }] },
        "hello",
      );
      const unpacked = unpackFiles(payload);
      expect(unpacked.files[0].name).toBe("file");
      expect(unpacked.files[0].type).toBe("application/octet-stream");
      expect(new TextDecoder().decode(unpacked.files[0].bytes)).toBe("hello");
    });

    it("clamps negative offsets and oversized slices", () => {
      const payload = buildBundle(
        {
          version: 1,
          files: [{ name: "a.txt", type: "text/plain", size: 1e9, offset: -50 }],
        },
        "hello",
      );
      const unpacked = unpackFiles(payload);
      expect(new TextDecoder().decode(unpacked.files[0].bytes)).toBe("hello");
    });

    it("rejects non-object manifest entries", () => {
      expect(() => unpackFiles(buildBundle({ version: 1, files: [null] }))).toThrow(
        "Invalid bundle manifest.",
      );
    });

    it("rejects manifests that are not objects", () => {
      expect(() => unpackFiles(buildBundle(null))).toThrow("Unsupported bundle version.");
    });
  });
});
