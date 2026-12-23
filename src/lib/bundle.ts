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
const MIME_TYPE_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;
const PDF_EXTENSION = /\.pdf$/i;

/**
 * Manifest entries come from the (encrypted but attacker-controlled) payload.
 * The preview renders `*.pdf` names inside an iframe, so the recorded MIME type
 * must never contradict that decision — otherwise HTML/SVG bytes named `*.pdf`
 * would be loaded as a document. Unknown or malformed types fall back to
 * octet-stream; `*.pdf` names are always served as application/pdf.
 */
function sanitizeMimeType(value: unknown, name: string): string {
  if (PDF_EXTENSION.test(name)) {
    return "application/pdf";
  }
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return MIME_TYPE_PATTERN.test(candidate) ? candidate : "application/octet-stream";
}

function sliceFileBytes(
  payload: Uint8Array<ArrayBuffer>,
  dataStart: number,
  offset: unknown,
  size: unknown,
): Uint8Array<ArrayBuffer> {
  const rawOffset = typeof offset === "number" && Number.isFinite(offset) ? Math.max(0, offset) : 0;
  const rawSize = typeof size === "number" && Number.isFinite(size) ? Math.max(0, size) : 0;
  const start = Math.min(payload.byteLength, dataStart + rawOffset);
  const end = Math.min(payload.byteLength, start + rawSize);
  return payload.slice(start, end);
}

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
  const parsed: unknown = JSON.parse(
    new TextDecoder().decode(payload.slice(HEADER_LENGTH, dataStart)),
  );

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { files?: unknown }).files)
  ) {
    throw new Error("Unsupported bundle version.");
  }
  const manifest = parsed as { files: unknown[]; note?: unknown };

  return {
    files: manifest.files.map((entry) => {
      if (typeof entry !== "object" || entry === null) {
        throw new Error("Invalid bundle manifest.");
      }
      const { name, type, offset, size } = entry as Partial<BundleManifestEntry>;
      const fileName = typeof name === "string" && name.length > 0 ? name : "file";
      return {
        name: fileName,
        type: sanitizeMimeType(type, fileName),
        bytes: sliceFileBytes(payload, dataStart, offset, size),
      };
    }),
    note: typeof manifest.note === "string" && manifest.note.length > 0 ? manifest.note : undefined,
  };
}
