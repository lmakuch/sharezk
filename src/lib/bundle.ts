/**
 * Bundle format for file uploads: one or more files are packed into a single
 * plaintext buffer before encryption, so the zero-knowledge flow stays the
 * same (one ciphertext blob per secret).
 *
 * Layout (little endian):
 *   [4 bytes magic "SZK1"][4 bytes manifest length][manifest JSON (UTF-8)][file bytes…]
 *
 * The manifest lists each file's name, mime type, byte size and offset into
 * the data section.
 */

export interface BundleFileInput {
  name: string;
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

export interface BundleFile {
  name: string;
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

interface BundleManifestEntry {
  name: string;
  type: string;
  size: number;
  offset: number;
}

interface BundleManifest {
  version: 1;
  note?: string;
  files: BundleManifestEntry[];
}

export interface UnpackedBundle {
  files: BundleFile[];
  note?: string;
}

const MAGIC = [0x53, 0x5a, 0x4b, 0x31]; // "SZK1"
const HEADER_LENGTH = 8;

export function packFiles(files: BundleFileInput[], note?: string): Uint8Array<ArrayBuffer> {
  let dataLength = 0;
  const entries: BundleManifestEntry[] = files.map((file) => {
    const entry: BundleManifestEntry = {
      name: file.name,
      type: file.type,
      size: file.bytes.byteLength,
      offset: dataLength,
    };
    dataLength += file.bytes.byteLength;
    return entry;
  });

  const manifest: BundleManifest = note
    ? { version: 1, note, files: entries }
    : { version: 1, files: entries };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));

  const output = new Uint8Array(HEADER_LENGTH + manifestBytes.byteLength + dataLength);
  output.set(MAGIC, 0);
  new DataView(output.buffer).setUint32(4, manifestBytes.byteLength, true);
  output.set(manifestBytes, HEADER_LENGTH);

  let cursor = HEADER_LENGTH + manifestBytes.byteLength;
  for (const file of files) {
    output.set(file.bytes, cursor);
    cursor += file.bytes.byteLength;
  }
  return output;
}

export function unpackFiles(payload: Uint8Array<ArrayBuffer>): UnpackedBundle {
  const hasMagic =
    payload.byteLength >= HEADER_LENGTH && MAGIC.every((byte, index) => payload[index] === byte);
  if (!hasMagic) {
    throw new Error("Not a sharezk bundle.");
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const manifestLength = view.getUint32(4, true);
  const dataStart = HEADER_LENGTH + manifestLength;
  const manifest = JSON.parse(
    new TextDecoder().decode(payload.slice(HEADER_LENGTH, dataStart)),
  ) as BundleManifest;

  if (manifest.version !== 1 || !Array.isArray(manifest.files)) {
    throw new Error("Unsupported bundle version.");
  }

  return {
    files: manifest.files.map((entry) => ({
      name: entry.name,
      type: entry.type,
      bytes: payload.slice(dataStart + entry.offset, dataStart + entry.offset + entry.size),
    })),
    note:
      typeof manifest.note === "string" && manifest.note.length > 0 ? manifest.note : undefined,
  };
}
