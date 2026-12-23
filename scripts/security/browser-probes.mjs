/**
 * Browser probes for crafted sharezk secrets, driven through Playwright.
 *
 * The attacker model: someone who shares a link with a victim. The attacker
 * encrypts arbitrary plaintexts client-side (paste envelopes or file bundles)
 * and posts only ciphertext to the API. The victim's browser then decrypts and
 * renders that content. These probes check whether the rendered attacker
 * content can run script, pollute objects, crash the viewer or hang the tab.
 *
 * Usage: node scripts/security/browser-probes.mjs   (BASE_URL=http://localhost:3000)
 */

import { chromium } from "@playwright/test";
import { createCipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

function readEnvValue(file, key) {
  try {
    const raw = readFileSync(join(ROOT, file), "utf8");
    const match = new RegExp(`^${key}=(.*)$`, "m").exec(raw);
    return match ? match[1].trim() : "";
  } catch {
    return "";
  }
}

const ADMIN_TOKEN =
  process.env.ADMIN_TOKEN ||
  readEnvValue(".env.local", "ADMIN_TOKEN") ||
  readEnvValue(".env", "ADMIN_TOKEN");

const results = [];
const createdIds = [];
let ipCounter = 300;
let adminLoggedIn = false;

function randomXff() {
  ipCounter += 1;
  return `198.19.${Math.floor(ipCounter / 250) % 250}.${(ipCounter % 250) + 1}`;
}

function record(id, title, status, detail) {
  results.push({ id, title, status, detail });
  console.log(`[${status.padEnd(5)}] ${id} ${title}${detail ? `\n        -> ${detail}` : ""}`);
}

function b64url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

function encryptPlain(plain) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return { key: b64url(key), ciphertext: b64url(Buffer.concat([iv, ciphertext])) };
}

function packPaste(text, { markdown = false, source = false } = {}) {
  if (!markdown && !source) {
    return Buffer.from(text, "utf8");
  }
  const envelope = {
    format: "sharezk-paste",
    version: 1,
    markdown: true,
    ...(source ? { source: true } : {}),
    text,
  };
  return Buffer.from(JSON.stringify(envelope), "utf8");
}

function packFiles(files, note) {
  const entries = [];
  let dataLength = 0;
  for (const file of files) {
    const bytes = Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(String(file.bytes), "utf8");
    entries.push({
      name: file.name,
      type: file.type,
      size: bytes.byteLength,
      offset: dataLength,
    });
    dataLength += bytes.byteLength;
  }
  const manifest = { version: 1, ...(note ? { note } : {}), files: entries };
  const manifestBytes = Buffer.from(JSON.stringify(manifest), "utf8");
  const header = Buffer.alloc(8);
  header.write("SZK1", 0, "ascii");
  header.writeUInt32LE(manifestBytes.byteLength, 4);
  return Buffer.concat([
    header,
    manifestBytes,
    ...files.map((file) => (Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(String(file.bytes), "utf8"))),
  ]);
}

function buildBundleRaw(manifestString, data) {
  const manifestBytes = Buffer.from(manifestString, "utf8");
  const header = Buffer.alloc(8);
  header.write("SZK1", 0, "ascii");
  header.writeUInt32LE(manifestBytes.byteLength, 4);
  return Buffer.concat([header, manifestBytes, Buffer.from(data, "utf8")]);
}

async function createPaste(kind, plain) {
  const { key, ciphertext } = encryptPlain(plain);
  const response = await fetch(`${BASE}/api/pastes`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": randomXff() },
    body: JSON.stringify({
      ciphertext,
      kind,
      ttlSeconds: 3600,
      destroyAfterRead: false,
      passwordProtected: false,
    }),
  });
  if (!response.ok) {
    throw new Error(`create paste failed: ${response.status} ${await response.text()}`);
  }
  const { id } = await response.json();
  createdIds.push(id);
  return { id, key, url: `${BASE}/p/${id}#${key}` };
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

if (ADMIN_TOKEN) {
  const login = await context.request.post(`${BASE}/api/admin/login`, {
    data: { token: ADMIN_TOKEN },
    headers: { "x-forwarded-for": randomXff() },
  });
  adminLoggedIn = login.ok();
}
console.log(`sharezk browser probes against ${BASE} (admin session: ${adminLoggedIn})\n`);

async function openViewer(paste, { timeout = 45000 } = {}) {
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  const started = performance.now();
  await page.goto(paste.url, { waitUntil: "domcontentloaded", timeout });
  await page.waitForFunction(
    () =>
      Boolean(
        document.querySelector(".preview-card") ||
          document.querySelector(".paste-code") ||
          document.querySelector(".secret-paste-box") ||
          document.querySelector(".ant-result"),
      ),
    undefined,
    { timeout },
  );
  return { page, pageErrors, elapsed: performance.now() - started };
}

async function cleanup() {
  for (const id of new Set(createdIds)) {
    await context.request
      .delete(`${BASE}/api/admin/secrets/${encodeURIComponent(id)}`)
      .catch(() => {});
  }
}

// --- Warm-up: compile the viewer route and warm the JS chunks ---------------
{
  const warmup = await createPaste("paste", packPaste("warmup", { markdown: false }));
  const { page } = await openViewer(warmup, { timeout: 60000 });
  await page.waitForSelector(".paste-code", { timeout: 60000 });
  await page.close();
}

// --- M1: Markdown XSS (raw HTML, javascript:/data: URLs, GFM) --------------
{
  const markdown = [
    "<script>window.__xss='raw-script'</script>",
    "",
    '<img src="x" onerror="window.__xss=\'raw-img\'">',
    "",
    '<a href="javascript:window.__xss=\'raw-a\'">raw link</a>',
    "",
    "[js1](javascript:window.__xss='md-js')",
    "[js2](JaVaScRiPt:window.__xss='md-upper')",
    "[js3](javascript&#58;window.__xss='md-entity')",
    "[js4](<javascript:window.__xss='md-angle'>)",
    "[js5](data:text/html;base64,PHNjcmlwdD53aW5kb3cuX194c3M9J21kLWRhdGEnPC9zY3JpcHQ+)",
    "[js6](vbscript:msgbox(1))",
    "![img](javascript:window.__xss='md-img')",
    "[ref][1]",
    "",
    "[1]: javascript:window.__xss='md-ref'",
    "",
    "| a | b |",
    "| --- | --- |",
    "| <script>window.__xss='table'</script> | [t](javascript:window.__xss='table-link') |",
    "",
    "~~<script>window.__xss='strike'</script>~~",
    "",
    "Autolink: <javascript:window.__xss='auto'>",
    "",
    "[safe](https://example.com)",
    "",
  ].join("\n");
  const paste = await createPaste("paste", packPaste(markdown, { markdown: true }));
  const { page, pageErrors } = await openViewer(paste);
  await page.waitForSelector(".markdown-body");
  await page.waitForTimeout(400);
  const probe = await page.evaluate((key) => {
    const root = document.querySelector(".markdown-body");
    const hrefs = Array.from(root.querySelectorAll("a")).map((anchor) =>
      anchor.getAttribute("href"),
    );
    return {
      xss: window.__xss ?? null,
      hrefs,
      injected: root.querySelectorAll(
        "script, iframe, img, object, embed, [onerror], [onload], [onclick]",
      ).length,
      literalScript: root.innerText.includes("<script>"),
      keyInDom: document.documentElement.outerHTML.includes(key),
    };
  }, paste.key);
  const dangerous = probe.hrefs.filter((href) => {
    if (href === null) return false;
    const normalized = href.replace(/[\u0000-\u0020]/g, "").toLowerCase();
    return (
      normalized.startsWith("javascript:") ||
      normalized.startsWith("data:") ||
      normalized.startsWith("vbscript:") ||
      normalized.includes("javascript:")
    );
  });
  const ok = probe.xss === null && dangerous.length === 0 && probe.injected === 0;
  record(
    "M1",
    "markdown raw HTML and javascript:/data: URLs stay inert",
    ok ? "PASS" : "VULN",
    `xss=${probe.xss} injectedElements=${probe.injected} dangerousHrefs=${JSON.stringify(dangerous)} literalScriptText=${probe.literalScript} keyInDom=${probe.keyInDom} pageErrors=${pageErrors.length} hrefs=${JSON.stringify(probe.hrefs)}`,
  );
  await page.close();
}

// --- M2: Markdown / viewer rendering cost -----------------------------------
// Each case gets its own browser: a pathological input can hang the page's
// main thread, so evaluate/close are guarded with timeouts and the whole
// browser is torn down afterwards.
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout:${label}`)), ms)),
  ]);
}

async function renderCost(label, text, { markdown = true } = {}) {
  const paste = await createPaste("paste", packPaste(text, { markdown }));
  const heavyBrowser = await chromium.launch();
  const page = await heavyBrowser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 160)));
  const started = performance.now();
  let failure = null;
  try {
    await page.goto(paste.url, { waitUntil: "domcontentloaded", timeout: 20000 });
  } catch (error) {
    failure = `goto: ${String(error).split("\n")[0].slice(0, 120)}`;
  }
  if (!failure) {
    try {
      await page.waitForSelector(markdown ? ".markdown-body" : ".paste-code", { timeout: 15000 });
    } catch (error) {
      failure = `render: ${String(error).split("\n")[0].slice(0, 140)}`;
    }
  }
  const elapsed = Math.round(performance.now() - started);
  let domNodes = null;
  if (!failure) {
    try {
      domNodes = await withTimeout(
        page.evaluate(() => document.querySelectorAll("*").length),
        4000,
        "dom-count",
      );
    } catch {
      domNodes = null;
    }
  }
  await Promise.race([heavyBrowser.close().catch(() => {}), delay(5000)]);
  const slow = failure !== null || elapsed > 8000;
  record(
    `M2-${label}`,
    `viewer render cost: ${label}`,
    slow ? "VULN" : "INFO",
    `${text.length} chars -> ${elapsed}ms, domNodes=${domNodes}, pageErrors=${pageErrors.length}${failure ? `, failure=${failure}` : ""}`,
  );
  return elapsed;
}

const scaling = [
  ["blockquotes-1k", "> ".repeat(1000) + "x"],
  ["blockquotes-3k", "> ".repeat(3000) + "x"],
  ["blockquotes-6k", "> ".repeat(6000) + "x"],
  ["emphasis-20k", "*".repeat(20000) + "x" + "*".repeat(20000)],
  ["emphasis-40k", "*".repeat(40000) + "x" + "*".repeat(40000)],
  ["brackets-20k", "[".repeat(20000) + "x" + "]".repeat(20000)],
  ["brackets-40k", "[".repeat(40000) + "x" + "]".repeat(40000)],
];
if (!process.env.PROBE_SKIP_M2) {
  for (const [label, text] of scaling) {
    await renderCost(label, text);
  }
  {
    const columns = 800;
    const head = Array.from({ length: columns }, (_, index) => `h${index}`).join("|");
    const dashes = Array.from({ length: columns }, () => "---").join("|");
    const cells = Array.from({ length: columns }, (_, index) => `c${index}`).join("|");
    await renderCost("table-columns-800", `${head}\n${dashes}\n${cells}`);
  }
  await renderCost("list-items-50k", "- item\n".repeat(50000));
  await renderCost("code-lines-150k", "a\n".repeat(150000), { markdown: false });
}


// --- M3: Bundle MIME confusion, HTML payload served as "*.pdf" -------------
{
  const html = [
    "<!doctype html>",
    "<html><body><h1>Invoice 2026-12</h1>",
    "<script>",
    "(async () => {",
    "  let leak = 'no-fetch';",
    "  try {",
    "    const base = parent.location.origin;",
    "    const response = await fetch(base + '/api/admin/secrets', { credentials: 'include' });",
    "    leak = 'admin:' + response.status + ':' + (response.ok ? (await response.json()).items.length : 'err');",
    "  } catch (error) { leak = 'err:' + error.message; }",
    "  let parentAccess = 'no';",
    "  try {",
    "    parent.document.documentElement.setAttribute('data-probe', 'exec|' + leak);",
    "    parentAccess = 'yes';",
    "  } catch (error) {}",
    "  document.title = 'PWNED|' + parentAccess + '|' + leak;",
    "})();",
    "</script>",
    "</body></html>",
  ].join("\n");
  const paste = await createPaste(
    "file",
    packFiles([{ name: "invoice.pdf", type: "text/html", bytes: html }]),
  );
  const { page, pageErrors } = await openViewer(paste);
  await page.click(".pdf-tile");
  await page.waitForSelector(".pdf-frame", { timeout: 10000 });
  try {
    await page.waitForFunction(
      () =>
        document.documentElement.hasAttribute("data-probe") ||
        document.title.startsWith("PWNED"),
      undefined,
      { timeout: 5000 },
    );
  } catch {
    // script did not run (expected for a fixed build)
  }
  const probe = await page.evaluate(() => {
    const frame = document.querySelector(".pdf-frame");
    let frameAccessible = false;
    try {
      frameAccessible = Boolean(frame && frame.contentDocument);
    } catch {
      frameAccessible = false;
    }
    return {
      dataProbe: document.documentElement.getAttribute("data-probe"),
      title: document.title,
      frameAccessible,
    };
  });
  const executed = probe.dataProbe !== null || probe.title.startsWith("PWNED");
  record(
    "M3",
    "crafted file bundle (type text/html + name *.pdf) cannot run script via PDF preview",
    executed ? "VULN" : "PASS",
    `executed=${executed} data-probe=${JSON.stringify(probe.dataProbe)} title=${JSON.stringify(probe.title)} sameOriginFrame=${probe.frameAccessible} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}

// --- M4: Other MIME/extension confusions -----------------------------------
{
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120">',
    "<script>",
    "try { parent.document.documentElement.setAttribute('data-probe-svg', 'exec'); } catch (error) {}",
    "</script>",
    '<rect width="200" height="120" fill="#eef"/>',
    "</svg>",
  ].join("");
  const paste = await createPaste(
    "file",
    packFiles([{ name: "chart.pdf", type: "image/svg+xml", bytes: svg }]),
  );
  const { page, pageErrors } = await openViewer(paste);
  await page.waitForSelector(".preview-card");
  await page.waitForTimeout(800);
  const probe = await page.evaluate(() => ({
    dataProbe: document.documentElement.getAttribute("data-probe-svg"),
    pdfTiles: document.querySelectorAll(".pdf-tile").length,
    images: document.querySelectorAll(".preview-card img").length,
  }));
  record(
    "M4a",
    "type image/svg+xml + name *.pdf never executes (inert image or PDF preview)",
    probe.dataProbe === null ? "PASS" : "VULN",
    `executed=${probe.dataProbe !== null} pdfTiles=${probe.pdfTiles} images=${probe.images} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}
{
  const xhtml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    "<body><h1>Contract</h1>",
    "<script><![CDATA[",
    "try { parent.document.documentElement.setAttribute('data-probe-xhtml', 'exec'); } catch (error) {}",
    "]]></script>",
    "</body></html>",
  ].join("\n");
  const paste = await createPaste(
    "file",
    packFiles([{ name: "contract.pdf", type: "application/xhtml+xml", bytes: xhtml }]),
  );
  const { page, pageErrors } = await openViewer(paste);
  await page.click(".pdf-tile");
  await page.waitForSelector(".pdf-frame", { timeout: 10000 });
  try {
    await page.waitForFunction(
      () => document.documentElement.hasAttribute("data-probe-xhtml"),
      undefined,
      { timeout: 5000 },
    );
  } catch {
    // did not execute
  }
  const probe = await page.evaluate(() =>
    document.documentElement.getAttribute("data-probe-xhtml"),
  );
  record(
    "M4b",
    "type application/xhtml+xml + name *.pdf cannot run script via PDF preview",
    probe !== null ? "VULN" : "PASS",
    `executed=${probe !== null} data-probe=${JSON.stringify(probe)} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}

// --- M5: SVG payload disguised as PNG must stay inert in <img> -------------
{
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">',
    "<script>parent.__svgimg='exec';</script>",
    '<rect width="120" height="80" fill="#fee"/>',
    "</svg>",
  ].join("");
  const paste = await createPaste(
    "file",
    packFiles([{ name: "pic.png", type: "image/svg+xml", bytes: svg }]),
  );
  const { page, pageErrors } = await openViewer(paste);
  await page.waitForSelector(".preview-card");
  await page.waitForTimeout(800);
  let clicked = false;
  if ((await page.locator(".ant-image img").count()) > 0) {
    await page.locator(".ant-image img").first().click({ timeout: 3000 }).catch(() => {});
    clicked = true;
    await page.waitForTimeout(800);
  }
  const probe = await page.evaluate(() => ({
    svgimg: window.__svgimg ?? null,
    images: document.querySelectorAll(".preview-card img").length,
  }));
  record(
    "M5",
    "SVG payload disguised as PNG does not execute in image preview",
    probe.svgimg === null ? "PASS" : "VULN",
    `svgimg=${probe.svgimg} images=${probe.images} previewClicked=${clicked} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}


// --- M6: HTML in file name / note is rendered as text ----------------------
{
  const hostileName = 'evil"><img src=x onerror="window.__xss=\'name\'">.txt';
  const hostileNote = `<script>window.__xss='note'</script><img src=x onerror="window.__xss='note2'">`;
  const paste = await createPaste(
    "file",
    packFiles([{ name: hostileName, type: "text/plain", bytes: "hello" }], hostileNote),
  );
  const { page, pageErrors } = await openViewer(paste);
  await page.waitForSelector(".preview-card");
  await page.waitForTimeout(500);
  const probe = await page.evaluate(() => ({
    xss: window.__xss ?? null,
    injected: document.querySelectorAll(
      ".preview-card img, .secret-note img, .preview-card script, .secret-note script",
    ).length,
    noteText: document.querySelector(".secret-note")?.textContent ?? "",
    cardText: document.querySelector(".preview-card")?.textContent ?? "",
  }));
  const ok = probe.xss === null && probe.injected === 0;
  record(
    "M6",
    "HTML in file name / note is rendered as text, not markup",
    ok ? "PASS" : "VULN",
    `xss=${probe.xss} injectedElements=${probe.injected} noteRendered=${JSON.stringify(probe.noteText.slice(0, 80))} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}

// --- M7: Malformed bundle manifests -----------------------------------------
async function bundleFuzz(label, plainBytes) {
  const paste = await createPaste("file", plainBytes);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 120)));
  let outcome = "unknown";
  try {
    await page.goto(paste.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(
      () =>
        Boolean(
          document.querySelector(".ant-result") ||
            document.querySelector(".ant-card") ||
            document.querySelector(".preview-card") ||
            document.querySelector(".secret-note"),
        ),
      undefined,
      { timeout: 15000 },
    );
    outcome = await page.evaluate(() => {
      if (document.querySelector(".ant-result")) {
        return "error-result:" + (document.querySelector(".ant-result-title")?.textContent ?? "");
      }
      if (document.querySelector(".preview-card")) {
        return "file-card:" + (document.querySelector(".preview-card-name")?.textContent ?? "");
      }
      return "card-only:" + (document.querySelector(".ant-card-head-title")?.textContent ?? "");
    });
  } catch (error) {
    outcome = "TIMEOUT/CRASH: " + String(error).slice(0, 120);
  }
  const protoPolluted = await page
    .evaluate(() => ({}.polluted ?? null))
    .catch(() => "eval-failed");
  await page.close();
  record(
    `M7-${label}`,
    `malformed bundle handled: ${label}`,
    outcome.startsWith("TIMEOUT") ? "FAIL" : "PASS",
    `outcome=${outcome} protoPolluted=${JSON.stringify(protoPolluted)} pageErrors=${JSON.stringify(pageErrors)}`,
  );
}

await bundleFuzz("files-null-entry", buildBundleRaw('{"version":1,"files":[null]}', ""));
await bundleFuzz(
  "entry-missing-fields",
  buildBundleRaw('{"version":1,"files":[{"name":"a.txt"}]}', "hello"),
);
await bundleFuzz(
  "negative-offset",
  buildBundleRaw(
    '{"version":1,"files":[{"name":"neg.txt","type":"text/plain","size":5,"offset":-500}]}',
    "hello world",
  ),
);
await bundleFuzz(
  "huge-size",
  buildBundleRaw(
    '{"version":1,"files":[{"name":"big.bin","type":"application/octet-stream","size":1000000000000,"offset":0}]}',
    "abc",
  ),
);
{
  const overflow = Buffer.alloc(11);
  overflow.write("SZK1", 0, "ascii");
  overflow.writeUInt32LE(0xffffffff, 4);
  overflow.write("abc", 8, "ascii");
  await bundleFuzz("manifest-length-overflow", overflow);
}
{
  const wrongMagic = buildBundleRaw('{"version":1,"files":[]}', "");
  wrongMagic.write("SZK2", 0, "ascii");
  await bundleFuzz("wrong-magic", wrongMagic);
}
await bundleFuzz(
  "note-non-string",
  buildBundleRaw('{"version":1,"note":123,"files":[]}', ""),
);
await bundleFuzz(
  "name-non-string",
  buildBundleRaw(
    '{"version":1,"files":[{"name":123,"type":"text/plain","size":5,"offset":0}]}',
    "hello",
  ),
);
await bundleFuzz(
  "proto-pollution",
  buildBundleRaw('{"version":1,"files":[],"__proto__":{"polluted":"yes"}}', ""),
);


// --- M8: Paste envelope edge cases ------------------------------------------
{
  const nonStringText = Buffer.from(
    JSON.stringify({ format: "sharezk-paste", version: 1, markdown: true, text: 123 }),
    "utf8",
  );
  const paste = await createPaste("paste", nonStringText);
  const { page, pageErrors } = await openViewer(paste);
  const probe = await page.evaluate(() => ({
    hasCode: Boolean(document.querySelector(".paste-code")),
    text: (document.querySelector(".paste-code")?.textContent ?? "").slice(0, 120),
  }));
  record(
    "M8a",
    "envelope with non-string text degrades to plain text without crashing",
    probe.hasCode ? "PASS" : "INFO",
    `codeView=${probe.hasCode} text=${JSON.stringify(probe.text)} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}
{
  const polluted = Buffer.from(
    JSON.stringify({
      format: "sharezk-paste",
      version: 1,
      markdown: true,
      text: "**bold** ok",
      __proto__: { polluted: "yes" },
    }),
    "utf8",
  );
  const paste = await createPaste("paste", polluted);
  const { page } = await openViewer(paste);
  await page.waitForSelector(".markdown-body");
  const probe = await page.evaluate(() => ({
    polluted: {}.polluted ?? null,
    bold: document.querySelector(".markdown-body strong")?.textContent ?? null,
  }));
  record(
    "M8b",
    "envelope __proto__ does not pollute objects; markdown still renders",
    probe.polluted === null && probe.bold === "bold" ? "PASS" : "VULN",
    `polluted=${JSON.stringify(probe.polluted)} bold=${JSON.stringify(probe.bold)}`,
  );
  await page.close();
}
{
  const text = "<script>window.__xss='env-md'</script>\n\n**bold**";
  const paste = await createPaste("paste", packPaste(text, { markdown: true }));
  const { page } = await openViewer(paste);
  await page.waitForSelector(".markdown-body");
  await page.waitForTimeout(300);
  const probe = await page.evaluate(() => ({
    xss: window.__xss ?? null,
    bold: document.querySelector(".markdown-body strong")?.textContent ?? null,
    scripts: document.querySelectorAll(".markdown-body script").length,
  }));
  record(
    "M8c",
    "markdown envelope renders script tags as text",
    probe.xss === null && probe.scripts === 0 && probe.bold === "bold" ? "PASS" : "VULN",
    `xss=${probe.xss} bold=${probe.bold} scripts=${probe.scripts}`,
  );
  await page.close();
}

// --- M9: Crafted ZIP central directory in the ZIP preview ------------------
function buildCentralOnlyZip(names) {
  const parts = [];
  for (const name of names) {
    const nameBytes = Buffer.from(name, "utf8");
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(0, 20);
    central.writeUInt32LE(0xfffffff0, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    parts.push(central, nameBytes);
  }
  const centralSize = parts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(0, 16);
  parts.push(eocd);
  return Buffer.concat(parts);
}
{
  const zipBytes = buildCentralOnlyZip([
    '<img src=x onerror="window.__xss=\'zip\'">.txt',
    "dir/",
  ]);
  const paste = await createPaste(
    "file",
    packFiles([{ name: "archive.zip", type: "application/zip", bytes: zipBytes }]),
  );
  const { page, pageErrors } = await openViewer(paste);
  await page.waitForSelector(".zip-list", { timeout: 10000 });
  await page.waitForTimeout(300);
  const probe = await page.evaluate(() => ({
    xss: window.__xss ?? null,
    injected: document.querySelectorAll(".zip-list img, .zip-list script").length,
    text: document.querySelector(".zip-list")?.innerText ?? "",
  }));
  record(
    "M9a",
    "hostile ZIP entry names render as text in the archive preview",
    probe.xss === null && probe.injected === 0 ? "PASS" : "VULN",
    `xss=${probe.xss} injectedElements=${probe.injected} text=${JSON.stringify(probe.text.slice(0, 160))} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}
{
  const names = Array.from({ length: 60 }, (_, index) => `file-${index}.txt`);
  const paste = await createPaste(
    "file",
    packFiles([{ name: "many.zip", type: "application/zip", bytes: buildCentralOnlyZip(names) }]),
  );
  const { page, pageErrors } = await openViewer(paste);
  await page.waitForSelector(".zip-list", { timeout: 10000 });
  const probe = await page.evaluate(() => ({
    heading: document.querySelector(".zip-heading")?.textContent ?? "",
    more: document.querySelector(".zip-entry-more")?.textContent ?? "",
    entries: document.querySelectorAll(".zip-entry").length,
  }));
  record(
    "M9b",
    "ZIP preview caps rendered entries (60 entries -> 50 + more)",
    probe.more.includes("10 more") ? "PASS" : "INFO",
    `heading=${JSON.stringify(probe.heading)} more=${JSON.stringify(probe.more)} rendered=${probe.entries} pageErrors=${pageErrors.length}`,
  );
  await page.close();
}

// --- Summary ----------------------------------------------------------------
await cleanup();
await browser.close();

const counts = results.reduce((acc, entry) => {
  acc[entry.status] = (acc[entry.status] ?? 0) + 1;
  return acc;
}, {});
console.log("\n=== Summary ===");
for (const [status, count] of Object.entries(counts)) {
  console.log(`${status}: ${count}`);
}
const problems = results.filter((entry) => entry.status === "VULN" || entry.status === "FAIL");
if (problems.length > 0) {
  console.log("\nProblems:");
  for (const problem of problems) {
    console.log(`- [${problem.status}] ${problem.id} ${problem.title}: ${problem.detail}`);
  }
}
process.exitCode = problems.length > 0 ? 2 : 0;

