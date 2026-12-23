# Security review: crafted pastes

Threat model: an attacker shares a secret link with a victim. The attacker
controls the decrypted plaintext completely — either a paste (plain text or the
JSON envelope with `markdown: true`) or a file bundle (SZK1 container with an
attacker-authored JSON manifest: file names, MIME types, offsets, sizes, note).
The server only ever stores ciphertext; the victim's browser decrypts and
renders the attacker-controlled content.

The probes live in [`scripts/security/`](../scripts/security/) and were run
against a local dev server and a production build (`npm run build && npm start`).

- `node scripts/security/api-probes.mjs` — direct API abuse: crafted bodies,
  spoofed proxy headers, hostile ids, size-limit boundaries, admin auth.
- `node scripts/security/browser-probes.mjs` — Playwright: renders crafted
  pastes/bundles and checks script execution, DOM injection, parser robustness
  and render cost (set `PROBE_SKIP_M2=1` to skip the heavy render-cost cases).

## Summary

| ID | Finding | Severity | Status |
| --- | --- | --- | --- |
| M3, M4b | Same-origin script execution via crafted file bundle (`*.pdf` preview) | High | Fixed |
| R2–R4 | Rate-limit bypass via spoofed `X-Forwarded-For` | Medium | Fixed (proxied setups; see caveat) |
| L3 | Secret API responses without `Cache-Control: no-store` | Low | Fixed |
| M2 | Client-side DoS via crafted Markdown / huge line counts | Medium | Open (recommendations below) |
| C-unicode | Upload cap is measured in UTF-16 code units, not bytes | Low | Open (recommendations below) |

Final probe states: API probes 42 PASS / 2 INFO / 0 VULN; browser probes
(with `PROBE_SKIP_M2=1`) 20 PASS / 0 VULN; E2E suite 13/13 on a production
build (including the new `e2e/security.spec.ts`).

## 1. Same-origin script execution via crafted file bundles (fixed)

**Severity: High.** A crafted file secret could execute arbitrary script in
the viewer's origin when the victim clicked the PDF preview tile.

Root cause chain:

1. `src/lib/bundle.ts` (`unpackFiles`) trusted `name` and `type` from the
   attacker-controlled manifest and created `File` objects with that MIME type.
2. `src/components/file-preview.tsx` (`getPreviewKind`) classified a file as
   PDF when the MIME was `application/pdf` **or** the name ended in `.pdf`.
3. The PDF modal rendered `<iframe src={URL.createObjectURL(file)}>`. A blob
   URL keeps the blob's MIME type, so an attacker entry
   `{ name: "invoice.pdf", type: "text/html" }` was loaded as an **HTML
   document** inside a same-origin iframe.
4. CSP allowed it: `frame-src 'self' blob:` and `script-src 'unsafe-inline'`.

Proof (before the fix): the bundle contained HTML with a script that read
`parent.location.origin + "/api/admin/secrets"`. With an admin session in the
same browser, the probe recorded
`data-probe="exec|admin:200:35"` — the injected script ran with the viewer's
origin, accessed `parent.document` and read the admin API (`200`, item count).
`application/xhtml+xml` instead of `text/html` worked identically (M4b).

Impact: XSS in the app origin for anyone who opens a crafted link and clicks
the PDF tile; full parent-DOM access and same-origin API calls with the
viewer's cookies (e.g. admin session: list/delete secrets, change limits).

Fix (defense in depth):

- `src/lib/bundle.ts`: manifest sanitisation — `*.pdf` names are always typed
  `application/pdf`, MIME types are validated against a strict pattern and
  fall back to `application/octet-stream`, names/offsets/sizes are normalised
  and clamped, non-object entries are rejected.
- `src/components/file-preview.tsx`: the PDF iframe is always fed from
  `new Blob([file], { type: "application/pdf" })`, so the manifest-supplied
  MIME type can never become the iframe document type.
- Regression tests: `src/lib/bundle.test.ts` (sanitisation cases) and
  `e2e/security.spec.ts` (HTML and XHTML payloads named `*.pdf` stay inert,
  a real PDF still opens, blob recorder asserts `application/pdf`).

## 2. Rate-limit bypass via spoofed `X-Forwarded-For` (fixed, caveat below)

**Severity: Medium.** `getClientKey` in `src/lib/rate-limit.ts` used the
**first** entry of `X-Forwarded-For`. Reverse proxies that append
(`$proxy_add_x_forwarded_for` is the nginx default, and most managed proxies)
keep client-supplied entries in front, so a client could rotate or prepend
arbitrary values and open unlimited buckets.

Evidence before the fix (API probes):

- 15 creates with distinct `X-Forwarded-For` values: all `201` (limit is 10/min).
- `"<exhausted ip>, 10.0.0.7"` → `429`; `"10.9.9.9, <exhausted ip>"` → `201`.
- 12 wrong admin logins with rotating values: all `401`, no `429` — admin login
  brute force was not rate limited when a proxy appends.

Fix: the limiter now keys on the **rightmost** entry (the address the closest
proxy saw), configurable via `TRUST_PROXY_HOPS` (default `1`; raise for
multiple proxy layers, `0` ignores the header). Unit tests in
`src/lib/rate-limit.test.ts`; docs updated (`docs/api.md`, README table).

After the fix (probes simulate an appending proxy with a fixed rightmost
entry): R2 create limit holds (`10×201`, then `429`), R3 an exhausted bucket
stays exhausted when a value is prepended, R4 admin login limit holds
(`10×401`, then `429`).

Caveat (R5, informational): when the app is exposed **directly** (as in the
plain `docker run -p 3000:3000` example) no HTTP header can establish client
identity — a client still controls the whole `X-Forwarded-For` value and can
pick any bucket. Put the app behind a reverse proxy that appends or overwrites
the header (or set `TRUST_PROXY_HOPS` for your topology). Next.js route
handlers do not expose the socket peer address, so this cannot be solved
app-side for direct exposure.

## 3. Missing `Cache-Control: no-store` on secret responses (fixed)

**Severity: Low.** `GET /api/pastes/:id` (and the `peek` / `delete` /
create responses) had no `Cache-Control` header (`cache-control=(none)`).
While payloads are ciphertext, shared caches or browser caches could keep
secret responses and the one-time `deleteToken` beyond their intended life.

Fix: all responses of `POST /api/pastes` and `GET/DELETE /api/pastes/:id` now
send `Cache-Control: no-store`. Probe L3 passes.

## 4. Client-side DoS via crafted Markdown and large pastes (open)

**Severity: Medium (availability of the viewer tab).** Rendering of
attacker-supplied Markdown is unbounded. Measured with the browser probes
(M2, headless Chromium, dev server):

| Input | Size | Result |
| --- | --- | --- |
| 1,000 nested `> ` blockquotes | ~2 KB | **renderer tab crashed** (`Target crashed`, 1.8 s) |
| 3,000 / 6,000 nested blockquotes | 6 / 12 KB | still busy after 15 s |
| 20k / 40k `*` emphasis delimiters | 40 / 80 KB | still busy after 15 s |
| 20k / 40k `[` bracket delimiters | 40 / 80 KB | still busy after 15 s |
| 800-column GFM table | 11 KB | 1.5 s (ok) |
| 50,000 list items | 350 KB | still busy after 15 s |
| 150,000-line plain paste | 300 KB | still busy after 15 s (`PasteCodeView` renders 2 spans per line) |

The upload limit is 25 MB of content, so a link can be crafted to freeze or
crash the recipient's tab. This is a client-side availability issue (no data
exposure); the fix is a product decision. Options:

- Cap interactive Markdown rendering (e.g. render as plain text / source above
  a size threshold) and reject Markdown with pathological nesting
  (line-level cap on nested `>` markers, indentation depth, delimiter runs).
- Run the Markdown parse off the main thread (worker with timeout) or in a
  sandboxed iframe, and fall back to the source view on timeout.
- Virtualize `PasteCodeView` (windowed line rendering) instead of one element
  per line.

## 5. Size limit measured in UTF-16 code units (open, low)

`POST /api/pastes` checks `ciphertext.length`, which counts UTF-16 code units.
Non-ASCII payloads (e.g. emoji, 2 code units / 4 UTF-8 bytes; some scripts up
to 3 code units → 9 UTF-8 bytes) can therefore store up to ~3× the intended
byte limit. Recommendation: check `Buffer.byteLength(ciphertext, "utf8")` (or
`new TextEncoder().encode(ciphertext).byteLength`) against the limit.


## Checked and safe (no findings)

- **Markdown XSS (M1, M8c):** raw HTML (`<script>`, `<img onerror>`,
  `<a href=javascript:>`, tables, strikethrough, autolinks) is rendered as
  text; `javascript:`, `data:`, `vbscript:` destinations — plain, uppercase,
  HTML-entity encoded, angle-bracketed, reference-style and image variants —
  all become `href=""`; the custom `img` renderer never emits `<img>`; the
  decryption key is not present in the DOM after `history.replaceState`.
- **File names / notes (M6):** HTML in manifest names and notes is rendered
  as text (React escaping), no injected elements.
- **SVG disguised as PNG (M5):** `image/svg+xml` bytes with a `*.png` name
  render inside `<img>`; scripts do not execute (also in the Ant Design
  preview modal).
- **Bundle parser robustness (M7):** null entries, missing fields, negative
  offsets, huge sizes, manifest-length overflow, wrong magic, non-string
  note/name and `__proto__` payloads all end in a graceful error card or a
  sanitised file card — no crashes, no prototype pollution.
- **Paste envelope (M8):** non-string `text` degrades to plain text;
  `__proto__` does not pollute; Markdown envelope renders `<script>` as text.
- **ZIP preview (M9):** hostile entry names render as text, the list caps at
  50 entries, malformed central directories show "Could not read archive".
- **API validation (C-*, I1):** invalid JSON / null / array bodies, wrong
  types, out-of-range `ttlSeconds` (including `1e999` → `Infinity`),
  `maxViews` edge cases and `destroyAfterRead` capping all behave correctly;
  hostile ids (SQLi attempts, path traversal, script tags, 5 KB strings,
  unicode, `%00`) return `404` and never `5xx`; queries are parameterised.
- **Delete token (L4):** wrong token `404`, correct token `204` once, then
  `404`; only the SHA-256 of the token is stored.
- **Admin auth (A1–A6):** `401` without session / with forged cookie, wrong
  token rejected, cookie is `HttpOnly; SameSite=Strict`, admin list response
  never contains ciphertext; login is timing-safe (`sha256` + `timingSafeEqual`).
- **Zero-knowledge (L1, L2):** `peek` returns metadata only and does not
  consume; `GET` returns the ciphertext unchanged.
- **`.env` / `.env.local`** are git-ignored.

## Defense-in-depth recommendations (not changed)

- CSP currently allows `script-src 'unsafe-inline'` (needed for the inline
  theme script) and `frame-src blob:`. The XSS above was only possible because
  both were permissive. Moving the theme script to a hashed/nonced script and
  restricting `frame-src` would have contained it. Consider adding
  `Cross-Origin-Opener-Policy` and `Strict-Transport-Security` (when served
  over HTTPS).
- Add a request-body size limit before `request.json()` on `POST /api/pastes`
  (the ciphertext check happens after the whole body is buffered in memory).
- The rate limiter is a per-process in-memory map (as documented) — use a
  shared store when scaling horizontally.
- The rate-limit bucket map grows with distinct client keys until the window
  expires; consider a hard cap on tracked buckets for hostile traffic.

## Probe scripts

- `scripts/security/api-probes.mjs` — results on the fixed build:
  `44 checks: 42 PASS, 2 INFO, 0 VULN` (INFO: UTF-16 length note, direct-
  exposure XFF caveat).
- `scripts/security/browser-probes.mjs` — `PROBE_SKIP_M2=1`: `20 PASS, 0 VULN`.
  Full run also executes the M2 render-cost cases listed in section 4.
- `e2e/security.spec.ts` — permanent regression tests (part of `npm run test:e2e`).

