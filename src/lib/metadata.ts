/**
 * Metadata stripping for uploaded files, runs in the browser before encryption.
 *
 * - JPEG: removes APP1–APP15 (EXIF/XMP/IPTC) and COM segments without
 *   re-encoding. JFIF (APP0) and ICC profiles (APP2) are kept. When the EXIF
 *   orientation is not 1 the image is re-encoded through a canvas so the
 *   rotation is baked into the pixels instead of being lost.
 * - PNG: removes tEXt/zTXt/iTXt/eXIf/tIME chunks.
 * - WebP: removes EXIF/XMP chunks and clears the VP8X feature flags.
 * - PDF: rewritten via pdf-lib (loaded on demand) — Info dictionary and XMP
 *   metadata stream are removed.
 * - MP3: removes the ID3v2 header and the ID3v1 footer.
 *
 * Anything else — or any file that fails to parse — is returned unchanged.
 */

export interface FileBytes {
  name: string;
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

// --- JPEG -----------------------------------------------------------------

/** Reads the EXIF orientation (tag 0x0112) from an APP1 segment, defaulting to 1. */
function readExifOrientation(segment: Uint8Array): number {
  // FF E1 <len:2> "Exif\0\0" <TIFF header…>
  const exif = 4;
  if (segment.byteLength < exif + 6 + 8) {
    return 1;
  }
  const hasExifHeader =
    segment[exif] === 0x45 &&
    segment[exif + 1] === 0x78 &&
    segment[exif + 2] === 0x69 &&
    segment[exif + 3] === 0x66 &&
    segment[exif + 4] === 0x00 &&
    segment[exif + 5] === 0x00;
  if (!hasExifHeader) {
    return 1;
  }

  const tiff = exif + 6;
  const littleEndian = segment[tiff] === 0x49 && segment[tiff + 1] === 0x49; // "II"
  const bigEndian = segment[tiff] === 0x4d && segment[tiff + 1] === 0x4d; // "MM"
  if (!littleEndian && !bigEndian) {
    return 1;
  }

  const u16 = (offset: number) =>
    littleEndian
      ? segment[offset] | (segment[offset + 1] << 8)
      : (segment[offset] << 8) | segment[offset + 1];
  const u32 = (offset: number) =>
    littleEndian
      ? (segment[offset] |
          (segment[offset + 1] << 8) |
          (segment[offset + 2] << 16) |
          (segment[offset + 3] << 24)) >>>
        0
      : ((segment[offset] << 24) |
          (segment[offset + 1] << 16) |
          (segment[offset + 2] << 8) |
          segment[offset + 3]) >>>
        0;

  const ifdOffset = tiff + u32(tiff + 4);
  if (ifdOffset + 2 > segment.byteLength) {
    return 1;
  }
  const entryCount = u16(ifdOffset);
  for (let index = 0; index < entryCount; index += 1) {
    const entry = ifdOffset + 2 + index * 12;
    if (entry + 12 > segment.byteLength) {
      break;
    }
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function isIccProfileSegment(bytes: Uint8Array, signatureOffset: number): boolean {
  const signature = "ICC_PROFILE\u0000";
  if (signatureOffset + signature.length > bytes.byteLength) {
    return false;
  }
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[signatureOffset + index] !== signature.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

type JpegResult = { bytes: Uint8Array<ArrayBuffer> } | { reencode: true } | null;

function stripJpeg(bytes: Uint8Array<ArrayBuffer>): JpegResult {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }

  const parts: Uint8Array[] = [bytes.slice(0, 2)]; // SOI
  let orientation = 1;
  let modified = false;
  let cursor = 2;

  while (cursor + 4 <= bytes.byteLength) {
    if (bytes[cursor] !== 0xff) {
      return null;
    }
    if (bytes[cursor + 1] === 0xff) {
      cursor += 1; // fill byte
      continue;
    }

    const marker = bytes[cursor + 1];
    if (marker === 0xda || marker === 0xd9) {
      // Start of scan / end of image: copy the rest verbatim.
      parts.push(bytes.slice(cursor));
      cursor = bytes.byteLength;
      break;
    }

    const length = (bytes[cursor + 2] << 8) | bytes[cursor + 3];
    if (length < 2 || cursor + 2 + length > bytes.byteLength) {
      return null;
    }
    const end = cursor + 2 + length;

    const isApp = marker >= 0xe0 && marker <= 0xef;
    let drop = (isApp && marker >= 0xe1) || marker === 0xfe;
    if (marker === 0xe2 && isIccProfileSegment(bytes, cursor + 4)) {
      drop = false; // colour profiles are not private metadata
    }
    if (marker === 0xe1 && orientation === 1) {
      orientation = readExifOrientation(bytes.slice(cursor, end));
    }
    if (drop) {
      modified = true;
    } else {
      parts.push(bytes.slice(cursor, end));
    }
    cursor = end;
  }

  if (orientation !== 1) {
    return { reencode: true };
  }
  if (!modified) {
    return { bytes };
  }
  return { bytes: concatBytes(parts) };
}

// --- PNG ------------------------------------------------------------------

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_STRIP_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

function stripPng(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> | null {
  if (bytes.byteLength < 8 || !PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    return null;
  }

  const parts: Uint8Array[] = [bytes.slice(0, 8)];
  let modified = false;
  let cursor = 8;

  while (cursor + 12 <= bytes.byteLength) {
    const length =
      ((bytes[cursor] << 24) |
        (bytes[cursor + 1] << 16) |
        (bytes[cursor + 2] << 8) |
        bytes[cursor + 3]) >>>
      0;
    const type = String.fromCharCode(
      bytes[cursor + 4],
      bytes[cursor + 5],
      bytes[cursor + 6],
      bytes[cursor + 7],
    );
    const end = cursor + 12 + length;
    if (end > bytes.byteLength) {
      return null;
    }

    if (PNG_STRIP_CHUNKS.has(type)) {
      modified = true;
    } else {
      parts.push(bytes.slice(cursor, end));
    }
    cursor = end;
    if (type === "IEND") {
      break;
    }
  }

  if (!modified) {
    return bytes;
  }
  return concatBytes(parts);
}

// --- WebP -----------------------------------------------------------------

const WEBP_DROP_CHUNKS = new Set(["EXIF", "XMP "]);

function stripWebp(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> | null {
  if (bytes.byteLength < 12) {
    return null;
  }
  const isRiff =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46; // "RIFF"
  const isWebp =
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50; // "WEBP"
  if (!isRiff || !isWebp) {
    return null;
  }

  const parts: Uint8Array[] = [];
  let modified = false;
  let cursor = 12;

  while (cursor + 8 <= bytes.byteLength) {
    const fourcc = String.fromCharCode(
      bytes[cursor],
      bytes[cursor + 1],
      bytes[cursor + 2],
      bytes[cursor + 3],
    );
    const size =
      (bytes[cursor + 4] |
        (bytes[cursor + 5] << 8) |
        (bytes[cursor + 6] << 16) |
        (bytes[cursor + 7] << 24)) >>>
      0;
    const paddedSize = size + (size % 2);
    const end = Math.min(cursor + 8 + paddedSize, bytes.byteLength);

    if (WEBP_DROP_CHUNKS.has(fourcc)) {
      modified = true;
    } else if (fourcc === "VP8X") {
      // Clear the EXIF (0x08) and XMP (0x04) feature flags in the VP8X header.
      const chunk = bytes.slice(cursor, end);
      if (chunk.byteLength > 8) {
        chunk[8] = chunk[8] & ~0x0c;
      }
      parts.push(chunk);
    } else {
      parts.push(bytes.slice(cursor, end));
    }
    cursor += 8 + paddedSize;
  }

  if (!modified) {
    return bytes;
  }

  const bodySize = 4 + parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(8 + bodySize);
  output[0] = 0x52;
  output[1] = 0x49;
  output[2] = 0x46;
  output[3] = 0x46;
  new DataView(output.buffer).setUint32(4, bodySize, true);
  output[8] = 0x57;
  output[9] = 0x45;
  output[10] = 0x42;
  output[11] = 0x50;
  let offset = 12;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

// --- MP3 ------------------------------------------------------------------

function stripMp3(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> | null {
  let start = 0;
  let end = bytes.byteLength;

  const isId3v2 =
    bytes.byteLength >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33; // "ID3"
  if (isId3v2) {
    const size =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    const footer = (bytes[5] & 0x10) !== 0 ? 10 : 0;
    const tagEnd = 10 + size + footer;
    if (tagEnd <= end) {
      start = tagEnd;
    }
  }

  const hasId3v1 =
    end - start >= 128 &&
    bytes[end - 128] === 0x54 && // "T"
    bytes[end - 127] === 0x41 && // "A"
    bytes[end - 126] === 0x47; // "G"
  if (hasId3v1) {
    end -= 128;
  }

  if (start === 0 && end === bytes.byteLength) {
    return null;
  }
  return bytes.slice(start, end);
}

// --- PDF ------------------------------------------------------------------

type PdfLib = typeof import("pdf-lib");

async function loadPdfLib(): Promise<PdfLib> {
  const namespace = (await import("pdf-lib")) as PdfLib & { default?: PdfLib };
  const pdf = namespace.PDFDocument ? namespace : namespace.default;
  if (!pdf) {
    throw new Error("pdf-lib failed to load.");
  }
  return pdf;
}

async function stripPdf(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const { PDFDocument, PDFDict, PDFName, PDFRef } = await loadPdfLib();
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });

    // XMP metadata stream referenced from the catalog.
    const metadata = doc.catalog.get(PDFName.of("Metadata"));
    if (metadata) {
      doc.catalog.delete(PDFName.of("Metadata"));
      if (metadata instanceof PDFRef) {
        doc.context.delete(metadata);
      }
    }

    // Document information dictionary (Title, Author, Producer, dates, …).
    const infoEntry = doc.context.trailerInfo.Info;
    if (infoEntry instanceof PDFRef) {
      delete doc.context.trailerInfo.Info;
      doc.context.delete(infoEntry);
    } else if (infoEntry instanceof PDFDict) {
      for (const key of [
        "Title",
        "Author",
        "Subject",
        "Keywords",
        "Creator",
        "Producer",
        "CreationDate",
        "ModDate",
        "Trapped",
      ]) {
        infoEntry.delete(PDFName.of(key));
      }
    }

    return new Uint8Array(await doc.save());
  } catch {
    return null; // encrypted or malformed PDF: keep the original file
  }
}

// --- Images that need re-encoding (rotated JPEGs) ---------------------------

async function reencodeImage(input: FileBytes): Promise<Uint8Array<ArrayBuffer> | null> {
  if (typeof document === "undefined" || typeof createImageBitmap === "undefined") {
    return null;
  }
  try {
    const bitmap = await createImageBitmap(
      new Blob([input.bytes], { type: input.type || "image/jpeg" }),
    );
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) {
        return null;
      }
      context.drawImage(bitmap, 0, 0); // bakes the EXIF orientation into the pixels
      const outputType = input.type === "image/png" ? "image/png" : "image/jpeg";
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, outputType, 0.92),
      );
      if (!blob) {
        return null;
      }
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/**
 * Strips metadata from the given file bytes. Returns the original bytes when
 * the type is unsupported or the file cannot be parsed safely.
 */
export async function stripMetadata(input: FileBytes): Promise<Uint8Array<ArrayBuffer>> {
  const { bytes, name, type } = input;
  const lowerType = type.toLowerCase();

  if (lowerType === "image/jpeg" || /\.jpe?g$/i.test(name)) {
    const result = stripJpeg(bytes);
    if (result === null) {
      return bytes;
    }
    if ("reencode" in result) {
      return (await reencodeImage(input)) ?? bytes;
    }
    return result.bytes;
  }
  if (lowerType === "image/png" || /\.png$/i.test(name)) {
    return stripPng(bytes) ?? bytes;
  }
  if (lowerType === "image/webp" || /\.webp$/i.test(name)) {
    return stripWebp(bytes) ?? bytes;
  }
  if (lowerType === "application/pdf" || /\.pdf$/i.test(name)) {
    return (await stripPdf(bytes)) ?? bytes;
  }
  if (lowerType === "audio/mpeg" || lowerType === "audio/mp3" || /\.mp3$/i.test(name)) {
    return stripMp3(bytes) ?? bytes;
  }
  return bytes;
}
