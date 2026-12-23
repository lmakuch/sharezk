import { describe, expect, it } from "vitest";
import { packFiles, unpackFiles } from "@/lib/bundle";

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
});
