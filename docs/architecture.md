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
   markdown flag and a plain-text fallback.

## Viewer flow (`/p/<id>`)

The viewer first peeks the secret's metadata (`?peek=1`, non-consuming) and classifies
failures (expired/404, incomplete link, network with *Try again*, wrong key) instead of one
generic error.

- **Burn-after-read (no password):** a confirmation screen appears before the consuming
  `GET`; backing out keeps the secret alive.
- **Password-protected:** nothing is fetched up front. The password screen carries the
  burn-after-read warning; the consuming `GET` only happens when the password is submitted.
  Backing out never destroys an unread secret.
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
hover) plus revoke and prune-expired actions. The admin never sees secret content — only
ciphertext and metadata.

## Storage & rate limiting

Storage lives in `src/lib/store.ts`: PostgreSQL when `DATABASE_URL` is set (table `pastes`,
created on first use, expired rows pruned opportunistically) and an in-memory `Map` fallback
for local development. The store only ever sees ciphertext.

Per-IP fixed-window limits: create (10/min, env-tunable via `RATE_LIMIT_MAX` /
`RATE_LIMIT_WINDOW_MS`), read (120/min), delete (30/min), admin login (10/min); HTTP 429
with `Retry-After`.
