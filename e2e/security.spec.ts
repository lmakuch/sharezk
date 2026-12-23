import { createCipheriv, randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

/**
 * Regression tests for crafted file bundles. The manifest inside a bundle is
 * attacker-controlled: a file named `*.pdf` with a recorded `text/html` type
 * must never be rendered as a document in the viewer's origin.
 */

interface BundleFileInput {
  name: string;
  type: string;
  bytes: Buffer;
}

function encryptPlain(plain: Buffer): { key: string; ciphertext: string } {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return {
    key: key.toString("base64url"),
    ciphertext: Buffer.concat([iv, ciphertext]).toString("base64url"),
  };
}

function packBundle(files: BundleFileInput[]): Buffer {
  let dataLength = 0;
  const entries = files.map((file) => {
    const entry = {
      name: file.name,
      type: file.type,
      size: file.bytes.byteLength,
      offset: dataLength,
    };
    dataLength += file.bytes.byteLength;
    return entry;
  });
  const manifestBytes = Buffer.from(JSON.stringify({ version: 1, files: entries }), "utf8");
  const header = Buffer.alloc(8);
  header.write("SZK1", 0, "ascii");
  header.writeUInt32LE(manifestBytes.byteLength, 4);
  return Buffer.concat([header, manifestBytes, ...files.map((file) => file.bytes)]);
}

async function createFileSecretLink(
  request: APIRequestContext,
  bundle: Buffer,
): Promise<string> {
  const { key, ciphertext } = encryptPlain(bundle);
  const response = await request.post("/api/pastes", {
    data: {
      ciphertext,
      kind: "file",
      ttlSeconds: 3600,
      destroyAfterRead: false,
      passwordProtected: false,
    },
  });
  expect(response.status()).toBe(201);
  const { id } = (await response.json()) as { id: string };
  return `/p/${id}#${key}`;
}

/**
 * Records the MIME type of every blob URL the app creates. Fetching the blob
 * from the page itself is blocked by the app's CSP (`connect-src` has no
 * `blob:`), so the recorder is the reliable way to inspect what the PDF iframe
 * is actually served.
 */
async function installBlobRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = window as typeof window & { __blobTypes?: Map<string, string> };
    scope.__blobTypes = new Map();
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = original(obj);
      if (obj instanceof Blob) {
        scope.__blobTypes?.set(url, obj.type);
      }
      return url;
    };
  });
}

async function pdfFrameBlobType(page: Page): Promise<string> {
  return page.evaluate(() => {
    const scope = window as typeof window & { __blobTypes?: Map<string, string> };
    const frame = document.querySelector<HTMLIFrameElement>(".pdf-frame");
    if (!frame?.src) {
      return "";
    }
    return scope.__blobTypes?.get(frame.src) ?? "";
  });
}

const HTML_PAYLOAD = [
  "<!doctype html>",
  "<html><body><h1>Invoice</h1>",
  "<script>",
  "try { parent.document.documentElement.setAttribute('data-xss', 'executed'); } catch (error) {}",
  "</script>",
  "</body></html>",
].join("\n");

test("HTML file named *.pdf cannot execute script in the PDF preview", async ({
  page,
  request,
}) => {
  const bundle = packBundle([
    { name: "invoice.pdf", type: "text/html", bytes: Buffer.from(HTML_PAYLOAD, "utf8") },
  ]);
  await installBlobRecorder(page);
  await page.goto(await createFileSecretLink(request, bundle));
  await page.click(".pdf-tile");
  await page.waitForSelector(".pdf-frame");
  await page.waitForTimeout(800);

  const executed = await page.evaluate(() =>
    document.documentElement.getAttribute("data-xss"),
  );
  expect(executed).toBeNull();
  expect(await pdfFrameBlobType(page)).toBe("application/pdf");
});

test("XHTML file named *.pdf cannot execute script in the PDF preview", async ({
  page,
  request,
}) => {
  const payload = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<html xmlns="http://www.w3.org/1999/xhtml"><body>',
    "<script><![CDATA[",
    "try { parent.document.documentElement.setAttribute('data-xss', 'executed'); } catch (error) {}",
    "]]></script>",
    "</body></html>",
  ].join("\n");
  const bundle = packBundle([
    { name: "contract.pdf", type: "application/xhtml+xml", bytes: Buffer.from(payload, "utf8") },
  ]);
  await installBlobRecorder(page);
  await page.goto(await createFileSecretLink(request, bundle));
  await page.click(".pdf-tile");
  await page.waitForSelector(".pdf-frame");
  await page.waitForTimeout(800);

  const executed = await page.evaluate(() =>
    document.documentElement.getAttribute("data-xss"),
  );
  expect(executed).toBeNull();
  expect(await pdfFrameBlobType(page)).toBe("application/pdf");
});

test("a real PDF still opens in the preview iframe", async ({ page, request }) => {
  const document = await PDFDocument.create();
  document.addPage();
  const bytes = Buffer.from(await document.save());
  const bundle = packBundle([{ name: "document.pdf", type: "application/pdf", bytes }]);

  await installBlobRecorder(page);
  await page.goto(await createFileSecretLink(request, bundle));
  await page.click(".pdf-tile");
  await page.waitForSelector(".pdf-frame");
  expect(await pdfFrameBlobType(page)).toBe("application/pdf");
});
