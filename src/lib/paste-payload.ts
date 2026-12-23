/**
 * Paste payload envelope: wraps a paste into a JSON object before encryption
 * when it needs flags (currently: `markdown` and `source`). Plain pastes stay
 * raw UTF-8 text. The marker field makes detection unambiguous, so arbitrary
 * user text — including JSON documents that happen to have a `text` key — is
 * still treated as plain text. Plain text is accepted by `unpackPaste` as well,
 * which keeps older secrets (including ones with a former `title` field)
 * readable.
 */

const ENVELOPE_FORMAT = "sharezk-paste";
const ENVELOPE_VERSION = 1;

export interface PastePayload {
  text: string;
  markdown?: boolean;
  /** Markdown paste that opens in the source view by default. */
  source?: boolean;
}

export function packPaste(input: {
  text: string;
  markdown?: boolean;
  source?: boolean;
}): Uint8Array<ArrayBuffer> {
  const markdown = input.markdown === true || input.source === true;
  if (!markdown) {
    return new TextEncoder().encode(input.text);
  }
  return new TextEncoder().encode(
    JSON.stringify({
      format: ENVELOPE_FORMAT,
      version: ENVELOPE_VERSION,
      markdown: true,
      ...(input.source === true ? { source: true } : {}),
      text: input.text,
    }),
  );
}

export function unpackPaste(bytes: Uint8Array<ArrayBuffer>): PastePayload {
  const raw = new TextDecoder().decode(bytes);
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { format?: unknown }).format === ENVELOPE_FORMAT &&
      (parsed as { version?: unknown }).version === ENVELOPE_VERSION &&
      typeof (parsed as { text?: unknown }).text === "string"
    ) {
      const { text, markdown, source } = parsed as {
        text: string;
        markdown?: unknown;
        source?: unknown;
      };
      const isSource = source === true;
      return {
        text,
        ...(markdown === true || isSource ? { markdown: true } : {}),
        ...(isSource ? { source: true } : {}),
      };
    }
  } catch {
    // Not JSON — fall through to plain text.
  }
  return { text: raw };
}
