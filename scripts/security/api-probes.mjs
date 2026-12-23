/**
 * Security probes against a running sharezk instance (default: dev server on :3000).
 *
 * These probes simulate a malicious client that talks to the API directly and
 * bypasses the web UI: crafted JSON bodies, spoofed proxy headers, hostile
 * secret ids, size-limit boundaries and admin auth checks.
 *
 * Usage: node scripts/security/api-probes.mjs   (BASE_URL=http://localhost:3000)
 */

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
let ipCounter = 10;

function randomXff() {
  ipCounter += 1;
  return `198.18.${Math.floor(ipCounter / 250) % 250}.${(ipCounter % 250) + 1}`;
}

function record(id, title, status, detail) {
  results.push({ id, title, status, detail });
  const tag = status.padEnd(5);
  console.log(`[${tag}] ${id} ${title}${detail ? `\n        -> ${detail}` : ""}`);
}

async function call(path, { method = "GET", body, raw, headers = {}, xff = true } = {}) {
  const finalHeaders = { ...headers };
  if ((body !== undefined || raw !== undefined) && !finalHeaders["content-type"]) {
    finalHeaders["content-type"] = "application/json";
  }
  if (xff && !finalHeaders["x-forwarded-for"]) {
    finalHeaders["x-forwarded-for"] = randomXff();
  }
  const response = await fetch(BASE + path, {
    method,
    headers: finalHeaders,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const text = await response.text();
  let json = null;
  try {
    json = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    // non-JSON response
  }
  return { status: response.status, json, text, headers: response.headers };
}

function minimalBody(extra = {}) {
  return {
    ciphertext: "AAAA",
    kind: "paste",
    ttlSeconds: 60,
    destroyAfterRead: false,
    passwordProtected: false,
    ...extra,
  };
}

async function createPaste(extra = {}) {
  const response = await call("/api/pastes", { method: "POST", body: minimalBody(extra) });
  if (response.status === 201 && response.json?.id) {
    createdIds.push(response.json.id);
  }
  return response;
}

async function peek(id) {
  return call(`/api/pastes/${encodeURIComponent(id)}?peek=1`);
}

async function cleanup(adminCookie) {
  if (!adminCookie) {
    return;
  }
  for (const id of new Set(createdIds)) {
    await call(`/api/admin/secrets/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { cookie: adminCookie },
    });
  }
}

console.log(`sharezk API probes against ${BASE}\n`);

// --- 0. Baseline -----------------------------------------------------------
{
  const health = await call("/api/health");
  record(
    "A0",
    "health endpoint responds",
    health.status === 200 && health.json?.ok === true ? "PASS" : "FAIL",
    `status=${health.status}`,
  );
  const config = await call("/api/config");
  record(
    "A0b",
    "public config exposes only the two limit fields",
    config.status === 200 &&
      Object.keys(config.json ?? {}).sort().join(",") === "maxFileSizeBytes,maxTotalSizeBytes"
      ? "PASS"
      : "FAIL",
    JSON.stringify(config.json),
  );
}

// --- 1. Admin auth ----------------------------------------------------------
let adminCookie = "";
{
  const noAuth = await call("/api/admin/secrets");
  record(
    "A1",
    "admin secrets without session is rejected",
    noAuth.status === 401 ? "PASS" : "FAIL",
    `status=${noAuth.status}`,
  );

  const forged = await call("/api/admin/secrets", {
    headers: { cookie: "sharezk_admin=deadbeef" },
  });
  record(
    "A2",
    "admin secrets with forged cookie is rejected",
    forged.status === 401 ? "PASS" : "FAIL",
    `status=${forged.status}`,
  );

  const badLogin = await call("/api/admin/login", { method: "POST", body: { token: "wrong-token" } });
  record(
    "A3",
    "admin login with wrong token is rejected",
    badLogin.status === 401 ? "PASS" : "FAIL",
    `status=${badLogin.status}`,
  );

  if (!ADMIN_TOKEN) {
    record("A4", "admin token available for login probe", "SKIP", "no ADMIN_TOKEN in env/.env.local");
  } else {
    const login = await call("/api/admin/login", { method: "POST", body: { token: ADMIN_TOKEN } });
    const setCookie = login.headers.get("set-cookie") ?? "";
    record(
      "A4",
      "admin login with configured token succeeds",
      login.status === 200 ? "PASS" : "FAIL",
      `status=${login.status}`,
    );
    const cookieOk = /HttpOnly/i.test(setCookie) && /SameSite=Strict/i.test(setCookie);
    record(
      "A5",
      "admin session cookie is HttpOnly and SameSite=Strict",
      cookieOk ? "PASS" : "FAIL",
      setCookie.replace(/sharezk_admin=[^;]+/, "sharezk_admin=<redacted>") || "(no set-cookie)",
    );
    adminCookie = setCookie.split(";")[0];
    const list = await call("/api/admin/secrets", { headers: { cookie: adminCookie } });
    record(
      "A6",
      "admin secrets works with session and exposes no ciphertext",
      list.status === 200 &&
        Array.isArray(list.json?.items) &&
        !JSON.stringify(list.json).includes("ciphertext")
        ? "PASS"
        : "FAIL",
      `status=${list.status} items=${list.json?.items?.length} storage=${list.json?.storage}`,
    );
  }
}

// --- 2. Rate limiting -------------------------------------------------------
// A reverse proxy that appends (`$proxy_add_x_forwarded_for`) produces
// "<client-supplied entries>, <real client ip>". The limiter must key on the
// rightmost entry; spoofed entries further left must not open new buckets.
{
  const xff = "198.51.100.77";
  const statuses = [];
  for (let index = 0; index < 12; index += 1) {
    const response = await call("/api/pastes", {
      method: "POST",
      body: minimalBody(),
      headers: { "x-forwarded-for": xff },
    });
    statuses.push(response.status);
    if (response.status === 201 && response.json?.id) {
      createdIds.push(response.json.id);
    }
  }
  const fixedOk = statuses.filter((s) => s === 201).length === 10 && statuses[10] === 429;
  record(
    "R1",
    "fixed client hits 429 after the create limit (10/min)",
    fixedOk ? "PASS" : "FAIL",
    `statuses=${statuses.join(",")}`,
  );

  const proxied = [];
  for (let index = 0; index < 15; index += 1) {
    const response = await call("/api/pastes", {
      method: "POST",
      body: minimalBody(),
      headers: { "x-forwarded-for": `203.0.113.${index + 1}, 198.51.100.42` },
    });
    proxied.push(response.status);
    if (response.status === 201 && response.json?.id) {
      createdIds.push(response.json.id);
    }
  }
  const proxiedOk = proxied.filter((s) => s === 201).length === 10 && proxied[10] === 429;
  record(
    "R2",
    "spoofed left-hand XFF entries do not bypass the create limit behind an appending proxy",
    proxiedOk ? "PASS" : "VULN",
    `15 requests "<rotating forged>, 198.51.100.42" -> statuses=${proxied.join(",")}`,
  );

  const prepended = await call("/api/pastes", {
    method: "POST",
    body: minimalBody(),
    headers: { "x-forwarded-for": "10.9.9.9, 198.51.100.77" },
  });
  record(
    "R3",
    "limiter keys on the rightmost XFF entry (exhausted bucket stays exhausted)",
    prepended.status === 429 ? "PASS" : "VULN",
    `"10.9.9.9, 198.51.100.77" (bucket exhausted in R1) -> ${prepended.status}`,
  );

  // Admin login brute-force behind an appending proxy (rotating forged entry).
  const loginStatuses = [];
  for (let index = 0; index < 12; index += 1) {
    const response = await call("/api/admin/login", {
      method: "POST",
      body: { token: `wrong-${index}` },
      headers: { "x-forwarded-for": `192.0.2.${index + 1}, 198.51.100.99` },
    });
    loginStatuses.push(response.status);
  }
  const loginBlocked =
    loginStatuses.slice(0, 10).every((s) => s === 401) &&
    loginStatuses.slice(10).every((s) => s === 429);
  record(
    "R4",
    "admin login limit holds behind an appending proxy",
    loginBlocked ? "PASS" : "VULN",
    `12 bad logins "<rotating forged>, 198.51.100.99" -> statuses=${loginStatuses.join(",")}`,
  );

  // Informational: directly exposed deployments (no proxy) have no trusted
  // anchor in HTTP headers at all — a client can still pick any bucket.
  const direct = [];
  for (let index = 0; index < 3; index += 1) {
    const response = await call("/api/pastes", {
      method: "POST",
      body: minimalBody(),
      headers: { "x-forwarded-for": `203.0.113.${100 + index}` },
    });
    direct.push(response.status);
    if (response.status === 201 && response.json?.id) {
      createdIds.push(response.json.id);
    }
  }
  record(
    "R5",
    "direct exposure note: XFF is fully client-controlled without a proxy (informational)",
    "INFO",
    `single forged values -> ${direct.join(",")}; deploy behind a proxy / TRUST_PROXY_HOPS accordingly`,
  );
}

// --- 3. Crafted create bodies ----------------------------------------------
{
  const cases = [
    { name: "invalid JSON", raw: "{", expect: 400 },
    { name: "null body", raw: "null", expect: 400 },
    { name: "array body", raw: "[]", expect: 400 },
    { name: "numeric ciphertext", body: minimalBody({ ciphertext: 123 }), expect: 400 },
    { name: "empty ciphertext", body: minimalBody({ ciphertext: "" }), expect: 400 },
    { name: "invalid kind", body: minimalBody({ kind: "script" }), expect: 400 },
    { name: "ttl below minimum", body: minimalBody({ ttlSeconds: 59 }), expect: 400 },
    { name: "ttl above maximum", body: minimalBody({ ttlSeconds: 30 * 24 * 60 * 60 + 1 }), expect: 400 },
    { name: "ttl numeric overflow", raw: '{"ciphertext":"AAAA","kind":"paste","ttlSeconds":1e999}', expect: 400 },
    { name: "ttl as string", body: minimalBody({ ttlSeconds: "60" }), expect: 400 },
    { name: "missing ttl", raw: '{"ciphertext":"AAAA","kind":"paste"}', expect: 400 },
  ];
  for (const testCase of cases) {
    const response = await call("/api/pastes", {
      method: "POST",
      raw: testCase.raw,
      body: testCase.body,
    });
    const ok = response.status === testCase.expect;
    record(
      `C-${testCase.name}`,
      `crafted create body rejected: ${testCase.name}`,
      ok ? "PASS" : response.status >= 500 ? "FAIL" : "INFO",
      `status=${response.status} expected=${testCase.expect}`,
    );
  }

  const maxViewsCases = [
    { value: 0, expect: null },
    { value: -5, expect: null },
    { value: 1.5, expect: null },
    { value: 1001, expect: null },
    { value: "5", expect: null },
    { value: 1000, expect: 1000 },
    { value: 7, expect: 7 },
  ];
  for (const testCase of maxViewsCases) {
    const created = await createPaste({ maxViews: testCase.value });
    let actual = "n/a";
    if (created.status === 201 && created.json?.id) {
      const meta = await peek(created.json.id);
      actual = meta.json?.maxViews ?? null;
    }
    record(
      `C-maxViews-${JSON.stringify(testCase.value)}`,
      `maxViews sanitised: ${JSON.stringify(testCase.value)} -> ${JSON.stringify(testCase.expect)}`,
      created.status === 201 && actual === testCase.expect ? "PASS" : "FAIL",
      `create=${created.status} peek.maxViews=${JSON.stringify(actual)}`,
    );
  }

  const burn = await createPaste({ destroyAfterRead: true, maxViews: 50 });
  const burnMeta = burn.json?.id ? await peek(burn.json.id) : null;
  record(
    "C-burn-caps-maxViews",
    "destroyAfterRead caps maxViews at 1",
    burn.status === 201 &&
      burnMeta?.json?.maxViews === 1 &&
      burnMeta.json.destroyAfterRead === true
      ? "PASS"
      : "FAIL",
    `peek=${JSON.stringify(burnMeta?.json)}`,
  );

  const protoPayload =
    '{"ciphertext":"AAAA","kind":"paste","ttlSeconds":60,"__proto__":{"polluted":"yes"}}';
  const proto = await call("/api/pastes", { method: "POST", raw: protoPayload });
  if (proto.status === 201 && proto.json?.id) {
    createdIds.push(proto.json.id);
  }
  const configAfter = await call("/api/config");
  record(
    "C-proto-pollution",
    "__proto__ in create body does not pollute objects",
    proto.status === 201 && configAfter.json && !Object.hasOwn(configAfter.json, "polluted")
      ? "PASS"
      : "FAIL",
    `create=${proto.status} config=${JSON.stringify(configAfter.json)}`,
  );

  const unicode = await createPaste({ ciphertext: "💥".repeat(500) });
  record(
    "C-unicode-length",
    "limit is enforced on UTF-16 code units, not bytes (informational)",
    "INFO",
    `emoji payload of 1000 UTF-16 units (~4000 UTF-8 bytes) -> ${unicode.status}`,
  );
}

// --- 4. Hostile ids ---------------------------------------------------------
{
  const ids = [
    "' OR 1=1--",
    "1;DROP TABLE pastes",
    "<script>alert(1)</script>",
    "../../etc/passwd",
    "a".repeat(5000),
    "💥💥",
    "%00",
  ];
  let allSafe = true;
  const details = [];
  for (const id of ids) {
    const encoded = encodeURIComponent(id);
    const get = await call(`/api/pastes/${encoded}`);
    const meta = await call(`/api/pastes/${encoded}?peek=1`);
    const del = await call(`/api/pastes/${encoded}`, {
      method: "DELETE",
      headers: { "x-delete-token": "forged" },
    });
    const bad = [get.status, meta.status, del.status].some((s) => s >= 500);
    if (bad) {
      allSafe = false;
    }
    details.push(`${JSON.stringify(id.slice(0, 24))}:${get.status}/${meta.status}/${del.status}`);
  }
  record(
    "I1",
    "hostile ids never produce 5xx (no injection / crash)",
    allSafe ? "PASS" : "FAIL",
    details.join(" "),
  );
}


// --- 5. Size limits (via admin, always restored) ---------------------------
{
  const before = await call("/api/config");
  const original = before.json;
  if (!adminCookie || !original) {
    record("S0", "size limit boundary probe", "SKIP", "admin session or config unavailable");
  } else {
    try {
      const lowered = await call("/api/admin/limits", {
        method: "PUT",
        headers: { cookie: adminCookie },
        body: { maxFileSizeBytes: 1024, maxTotalSizeBytes: 1024 },
      });
      record("S1", "admin can lower upload limits", lowered.status === 200 ? "PASS" : "FAIL", `status=${lowered.status}`);

      const config = await call("/api/config");
      const maxLength = Math.ceil((1024 * 4) / 3) + 4096;
      const over = await call("/api/pastes", {
        method: "POST",
        body: minimalBody({ ciphertext: "A".repeat(maxLength + 1) }),
      });
      record(
        "S2",
        "ciphertext above maxCiphertextLength is rejected with 413",
        over.status === 413 ? "PASS" : "FAIL",
        `len=${maxLength + 1} status=${over.status} (config=${JSON.stringify(config.json)})`,
      );

      const under = await call("/api/pastes", {
        method: "POST",
        body: minimalBody({ ciphertext: "A".repeat(maxLength) }),
      });
      if (under.status === 201 && under.json?.id) {
        createdIds.push(under.json.id);
      }
      record(
        "S3",
        "ciphertext at maxCiphertextLength is accepted",
        under.status === 201 ? "PASS" : "FAIL",
        `len=${maxLength} status=${under.status}`,
      );

      const invalid = await call("/api/admin/limits", {
        method: "PUT",
        headers: { cookie: adminCookie },
        body: { maxFileSizeBytes: 4096, maxTotalSizeBytes: 1024 },
      });
      record(
        "S4",
        "invalid limits (total < single file) are rejected",
        invalid.status === 400 ? "PASS" : "FAIL",
        `status=${invalid.status}`,
      );
    } finally {
      const restore = await call("/api/admin/limits", {
        method: "PUT",
        headers: { cookie: adminCookie },
        body: original,
      });
      record("S5", "original limits restored", restore.status === 200 ? "PASS" : "FAIL", `status=${restore.status}`);
    }
  }
}

// --- 6. Lifecycle, delete token, zero-knowledge check ----------------------
{
  const created = await call("/api/pastes", {
    method: "POST",
    body: minimalBody({ ciphertext: "QUJDRA", kind: "paste", maxViews: null }),
  });
  const id = created.json?.id;
  const token = created.json?.deleteToken;
  if (id) {
    createdIds.push(id);
    const meta = await peek(id);
    record(
      "L1",
      "peek returns metadata without ciphertext and without consuming",
      meta.status === 200 && !("ciphertext" in (meta.json ?? {})) ? "PASS" : "FAIL",
      JSON.stringify(meta.json),
    );

    const fetched = await call(`/api/pastes/${encodeURIComponent(id)}`);
    const cacheControl = fetched.headers.get("cache-control") ?? "(none)";
    record(
      "L2",
      "GET returns the stored ciphertext unchanged",
      fetched.status === 200 && fetched.json?.ciphertext === "QUJDRA" ? "PASS" : "FAIL",
      `status=${fetched.status} cache-control=${cacheControl}`,
    );
    record(
      "L3",
      "GET secret responses disable caching (no-store)",
      /no-store/i.test(cacheControl) ? "PASS" : "INFO",
      `cache-control=${cacheControl}`,
    );

    if (token) {
      const wrong = await call(`/api/pastes/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { "x-delete-token": "wrong" },
      });
      const right = await call(`/api/pastes/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { "x-delete-token": token },
      });
      const again = await call(`/api/pastes/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { "x-delete-token": token },
      });
      record(
        "L4",
        "delete requires the exact token and is one-shot",
        wrong.status === 404 && right.status === 204 && again.status === 404 ? "PASS" : "FAIL",
        `wrong=${wrong.status} right=${right.status} again=${again.status}`,
      );
    }
  } else {
    record("L0", "create went through", "FAIL", `status=${created.status} body=${created.text}`);
  }
}

// --- Summary ----------------------------------------------------------------
await cleanup(adminCookie);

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

