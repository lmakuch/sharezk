# Architecture

## Zero-knowledge flow

1. The payload (UTF-8 text or file bytes) is encrypted with AES-GCM-256 using WebCrypto
   (`src/lib/crypto.ts`).
2. Without password: a random 256-bit key is generated and exported into the URL fragment
   (`/p/<id>#<base64url>`). The server only receives `{ ciphertext, metadata }`.
3. With password: the key is derived from `PBKDF2(password, salt)` (SHA-256, 600,000
   iterations); the fragment carries only the salt (`/p/<id>#s=<base64url>`). The password
   never leaves the browser.
4. Ciphertext format: 12-byte random IV + ciphertext, base64url encoded.
5. File uploads are packed into a binary bundle before encryption: `SZK1` magic + JSON
   manifest (name, type, size, offset per file) + concatenated file bytes
   (`src/lib/bundle.ts`). The viewer unpacks the bundle after decryption.
6. Pastes use the `sharezk-paste` envelope (`src/lib/paste-payload.ts`), which carries the
   markdown/source flags and a plain-text fallback. `source` marks a markdown paste that
   opens in the source view only (no rendered toggle).

## Viewer flow (`/p/<id>`)

The viewer first peeks the secret's metadata (`?peek=1`, non-consuming) and classifies
failures (expired/404, network with *Try again*) instead of one generic error. A missing or
invalid key in the link fragment does not dead-end: the viewer explains the problem and
asks for the decryption key (or full link) on the page (`src/lib/link-fragment.ts` accepts
a pasted full link or just the `#` fragment). Malformed keys are rejected before any
secret is fetched, and a key that fails to decrypt returns to that input with a hint.

- **Limited views:** secrets can cap their read count (`maxViews`; the burn-after-read switch
  is the special case of 1). Every read decrements the counter atomically and the last
  allowed view deletes the secret. The confirmation screen appears as soon as only one view
  is left (no password); backing out keeps the secret alive.
- **Password-protected:** nothing is fetched up front. The password screen carries the
  last-view warning when only one view is left; the consuming `GET` only happens when the
  password is submitted. Backing out never destroys an unread secret. If the link is
  missing its `#s=` salt, the same screen asks for both the password and the salt (or the
  full link) before the secret is fetched.
- After decryption the fragment is stripped from the address bar and the link is rebuilt
  for *Copy link*. Burned links offer *Repost* instead: the decrypted content (text or
  files) is handed to the create form in memory (`src/lib/repost.ts`) to mint a fresh
  secret.

Fetches are deduplicated per page session (`src/lib/api.ts`), so React Strict Mode's
double-invoked effects in dev cannot consume a burn-after-read secret twice. A wrong
password stays retryable because the ciphertext remains cached for the page session.

## Metadata stripping

Offered in file mode and enabled by default: JPEG EXIF/XMP/IPTC segments, PNG text/time
chunks, WebP EXIF/XMP, PDF info + XMP metadata (via `pdf-lib`, loaded on demand) and MP3
ID3 tags are removed in the browser before encryption. Rotated JPEGs are re-encoded so the
orientation is baked into the pixels instead of being lost with the EXIF block.

## Save to cloud

The file view offers *Google Drive* and *Dropbox* buttons that upload the decrypted files
straight from the browser into the user's own account. Fully client-side OAuth: Google
Identity Services token model (`drive.file` scope, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`) and
Dropbox OAuth 2.0 PKCE in a popup (`NEXT_PUBLIC_DROPBOX_APP_KEY`, redirect URI
`<origin>/dropbox-callback`). Providers without a configured client are hidden; when
neither is configured, the whole *Save to* section is omitted.

## Admin panel

`/admin` is gated by `ADMIN_TOKEN` (unset disables the panel). Sign-in is rate limited
(10/min per IP); sessions live in an HttpOnly, SameSite=Strict cookie containing a SHA-256
hash of the token (8 h). The dashboard shows aggregate stats and a metadata table of stored
secrets (ID, kind, payload size, flags, relative created/expires with the exact date on
hover) plus revoke and prune-expired actions. Upload limits and the default theme are
admin-editable at runtime. The admin never sees secret content — only ciphertext and
metadata.

## Storage & rate limiting

Storage lives in `src/lib/store.ts`: PostgreSQL when `DATABASE_URL` is set (tables `pastes`
and `settings`, created on first use, expired rows pruned opportunistically) and an
in-memory `Map` fallback for local development. View limits are stored as `max_views` and
decremented atomically on read (legacy `destroy_after_read` rows count as one view). The
store only ever sees ciphertext.

Upload size limits are admin-editable at runtime (stored in `settings`, defaults in
`src/lib/limits.ts`, exposed via `/api/config`). The server derives its ciphertext budget
from the configured total limit, so client validation, API validation and the deployment's
body-size cap stay in sync.

Per-IP fixed-window limits: create (10/min, env-tunable via `RATE_LIMIT_MAX` /
`RATE_LIMIT_WINDOW_MS`), read (120/min), delete (30/min), admin login (10/min); HTTP 429
with `Retry-After`.

## Security headers

`next.config.ts` sends a Content-Security-Policy (`'self'` by default; Google Identity and
Dropbox endpoints for *Save to cloud*, `blob:` for previews, `'unsafe-eval'` + `ws:` in dev
only), plus `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: no-referrer` and a restrictive `Permissions-Policy`.

## Theme & sharing

The UI supports light/dark mode (`src/lib/theme-mode.ts`). The deployment default is
admin-configurable (`/api/admin/theme`, stored in `settings`, light until changed) and is
applied server-side before the first paint; the toggle next to the GitHub link stores a
per-visitor override in `localStorage`. On devices with the Web Share API the create result
and viewer additionally offer a native *Share* button.
