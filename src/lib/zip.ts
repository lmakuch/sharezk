/**
 * Minimal ZIP toolkit, zero dependencies:
 * - `indexZip` lists entries by walking the central directory (no extraction).
 * - `createZip` writes archives in memory (deflate via CompressionStream when
 *   available, STORE fallback).
 * Plain (non-Zip64) archives only — everything stays far below 4 GB here.
 */

export interface ZipEntry {
  name: string;
  /** Uncompressed size in bytes. */
  size: number;
  /** Compressed size in bytes. */
  compressedSize: number;
  isDirectory: boolean;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_MIN_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;
const CENTRAL_HEADER_SIZE = 46;

export function indexZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.byteLength - EOCD_MIN_SIZE - MAX_COMMENT_SIZE);
  for (let offset = bytes.byteLength - EOCD_MIN_SIZE; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("ZIP end of central directory not found.");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new Error("ZIP64 archives are not supported.");
  }

  const entries: ZipEntry[] = [];
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (
      cursor + CENTRAL_HEADER_SIZE > bytes.byteLength ||
      view.getUint32(cursor, true) !== CENTRAL_SIGNATURE
    ) {
      throw new Error("Invalid ZIP central directory.");
    }

    const compressedSize = view.getUint32(cursor + 20, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);

    const name = new TextDecoder().decode(bytes.slice(cursor + CENTRAL_HEADER_SIZE, cursor + CENTRAL_HEADER_SIZE + nameLength));
    entries.push({ name, size, compressedSize, isDirectory: name.endsWith("/") });

    cursor += CENTRAL_HEADER_SIZE + nameLength + extraLength + commentLength;
  }

  return entries;
}

export interface ZipFileInput {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
}

// --- Writer ---------------------------------------------------------------

const LOCAL_SIGNATURE = 0x04034b50;
const UTF8_FLAG = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dateValue =
    (((date.getFullYear() - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { time, date: dateValue };
}

/** Returns raw deflate bytes, or `null` when CompressionStream is unavailable. */
async function deflateRaw(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
  if (typeof CompressionStream === "undefined") {
    return null;
  }
  try {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

interface PreparedEntry {
  nameBytes: Uint8Array;
  method: number;
  crc: number;
  data: Uint8Array<ArrayBuffer>;
  uncompressedSize: number;
  offset: number;
}

/**
 * Packs the given files into a ZIP archive in memory. Uses raw deflate when
 * CompressionStream is available and the result is smaller than the input;
 * otherwise entries are stored uncompressed (method 0).
 */
export async function createZip(files: ZipFileInput[], timestamp = new Date()): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(timestamp);

  const entries: PreparedEntry[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    let method = METHOD_STORE;
    let data = file.bytes;

    if (file.bytes.byteLength > 0) {
      const deflated = await deflateRaw(file.bytes);
      if (deflated && deflated.byteLength < file.bytes.byteLength) {
        method = METHOD_DEFLATE;
        data = deflated;
      }
    }

    entries.push({
      nameBytes,
      method,
      crc: crc32(file.bytes),
      data,
      uncompressedSize: file.bytes.byteLength,
      offset,
    });
    offset += 30 + nameBytes.byteLength + data.byteLength;
  }

  const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.nameBytes.byteLength, 0);
  const output = new Uint8Array(offset + centralSize + 22);
  const view = new DataView(output.buffer);
  let cursor = 0;

  for (const entry of entries) {
    view.setUint32(cursor, LOCAL_SIGNATURE, true);
    view.setUint16(cursor + 4, 20, true); // version needed to extract
    view.setUint16(cursor + 6, UTF8_FLAG, true);
    view.setUint16(cursor + 8, entry.method, true);
    view.setUint16(cursor + 10, time, true);
    view.setUint16(cursor + 12, date, true);
    view.setUint32(cursor + 14, entry.crc, true);
    view.setUint32(cursor + 18, entry.data.byteLength, true);
    view.setUint32(cursor + 22, entry.uncompressedSize, true);
    view.setUint16(cursor + 26, entry.nameBytes.byteLength, true);
    view.setUint16(cursor + 28, 0, true); // extra field length
    output.set(entry.nameBytes, cursor + 30);
    output.set(entry.data, cursor + 30 + entry.nameBytes.byteLength);
    cursor += 30 + entry.nameBytes.byteLength + entry.data.byteLength;
  }

  const centralOffset = cursor;

  for (const entry of entries) {
    view.setUint32(cursor, CENTRAL_SIGNATURE, true);
    view.setUint16(cursor + 4, 20, true); // version made by
    view.setUint16(cursor + 6, 20, true); // version needed to extract
    view.setUint16(cursor + 8, UTF8_FLAG, true);
    view.setUint16(cursor + 10, entry.method, true);
    view.setUint16(cursor + 12, time, true);
    view.setUint16(cursor + 14, date, true);
    view.setUint32(cursor + 16, entry.crc, true);
    view.setUint32(cursor + 20, entry.data.byteLength, true);
    view.setUint32(cursor + 24, entry.uncompressedSize, true);
    view.setUint16(cursor + 28, entry.nameBytes.byteLength, true);
    view.setUint16(cursor + 30, 0, true); // extra field length
    view.setUint16(cursor + 32, 0, true); // comment length
    view.setUint16(cursor + 34, 0, true); // disk number start
    view.setUint16(cursor + 36, 0, true); // internal attributes
    view.setUint32(cursor + 38, 0, true); // external attributes
    view.setUint32(cursor + 42, entry.offset, true);
    output.set(entry.nameBytes, cursor + 46);
    cursor += 46 + entry.nameBytes.byteLength;
  }

  // End of central directory record
  view.setUint32(cursor, EOCD_SIGNATURE, true);
  view.setUint16(cursor + 4, 0, true); // number of this disk
  view.setUint16(cursor + 6, 0, true); // disk with central directory
  view.setUint16(cursor + 8, entries.length, true);
  view.setUint16(cursor + 10, entries.length, true);
  view.setUint32(cursor + 12, centralSize, true);
  view.setUint32(cursor + 16, centralOffset, true);
  view.setUint16(cursor + 20, 0, true); // comment length

  return output;
}
