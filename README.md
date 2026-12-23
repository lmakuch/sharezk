# sharezk

A zero-knowledge pastebin built with Next.js 16 (App Router) and Ant Design 6.

Share text snippets or files through a single link. Everything is encrypted in
the browser before it leaves the device; the decryption key lives in the URL
fragment (`#…`), which browsers never send to the server.

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Without `DATABASE_URL` the app uses
an in-memory store (secrets vanish on restart).

### Run with Docker (PostgreSQL)

```bash
docker compose up --build
```

- `app` serves on [http://localhost:3000](http://localhost:3000), `db` is `postgres:17-alpine`
  with a named volume (`sharezk-db`); the app waits for the DB healthcheck and creates the
  `pastes` table on first use
- `DATABASE_URL` is wired via compose; tune create rate limits with `RATE_LIMIT_MAX` /
  `RATE_LIMIT_WINDOW_MS` and set `ADMIN_TOKEN` to enable `/admin` (see `.env.example`)

## Features

- **Paste or file upload** — toggle between text and file mode above the input; file mode
  supports multiple files (up to 10 MB each, 25 MB in total) with live previews and an
  optional note for the recipient. Pastes render code-style with small line numbers and
  can be flagged as Markdown: the create form then switches to a live split editor
  (editor-style input with line numbers and zebra-striped rows on the left, rendered GFM
  preview on the right, plus a character/word/line status bar) and the viewer renders the
  same GFM with a rendered/source toggle — the note and the markdown flag live inside the
  encrypted payload (`SZK1` manifest / `sharezk-paste` envelope)
- **File previews** — images as thumbnails (click to zoom), videos and audio with a player,
  PDFs in an embedded viewer, ZIP archives indexed into an entry list, text files with a
  snippet — in the form and in the viewer
- **Download all as ZIP** — the viewer packs all received files into a ZIP archive in the
  browser (deflate via `CompressionStream`, STORE fallback — no dependencies)
- **Save to cloud** — the file view offers *Google Drive* and *Dropbox* buttons that upload
  the decrypted files straight from the browser into the user's own account. Fully
  client-side OAuth: Google Identity Services token model (`drive.file` scope,
  `NEXT_PUBLIC_GOOGLE_CLIENT_ID`) and Dropbox OAuth 2.0 PKCE in a popup
  (`NEXT_PUBLIC_DROPBOX_APP_KEY`, redirect URI `<origin>/dropbox-callback`). Buttons show a
  clear message when the deployment has no client configured; see `.env.example`
- **Copy link / Repost** — non-burn secrets offer a *Copy link* button in the viewer (the
  link is rebuilt from the fragment before it is stripped off the address bar). Once a
  burn-after-read secret has been opened its link is dead, so the viewer offers *Repost*
  instead: the decrypted content (text or files) is handed to the create form in memory
  (`src/lib/repost.ts`) to mint a fresh secret with new settings
- **Metadata stripping** — offered in file mode and enabled by default: JPEG EXIF/XMP/IPTC
  segments, PNG text/time
  chunks, WebP EXIF/XMP, PDF info + XMP metadata (via `pdf-lib`, loaded on demand) and MP3
  ID3 tags are removed in the browser before encryption. Rotated JPEGs are re-encoded so
  the orientation is baked into the pixels instead of being lost with the EXIF block.
- **PostgreSQL persistence** — `pg`-backed store when `DATABASE_URL` is set (in-memory
  fallback for dev without a database); Docker Compose setup with `postgres:17` included
- **Rate limiting** — per-IP fixed-window limits on create (10/min, env-tunable), read
  (120/min) and delete (30/min); HTTP 429 with `Retry-After`
- **Delete token** — the creator receives a one-time delete token at creation; *Delete now*
  in the result panel revokes the link early (`DELETE /api/pastes/:id` with `x-delete-token`)
- **Viewer error UX** — failures are classified (expired/404, incomplete link, network with
  *Try again*, wrong key) instead of one generic error
- **Delete after** — time-to-live selector, default **1 day** (1 hour … 30 days)
- **Destroy after read** — the secret is removed on the first retrieval; the viewer
  asks for confirmation before it is opened for the first time
- **Password protection** — key derived from a password via PBKDF2-SHA-256
  (600k iterations); the link only carries the salt
- **Email notification** — hands the full link to your local mail client
  (`mailto:`), so neither the recipient nor the key ever reaches the server
- **Admin panel** — `/admin` is gated by `ADMIN_TOKEN` (unset disables the panel;
  sign-in is rate limited, sessions live in an HttpOnly cookie): aggregate stats
  (active/expired, pastes/files, password, one-time), a metadata table of stored secrets
  (ID, kind, payload size, flags, relative created/expires with exact date on hover) plus
  revoke and prune-expired actions. The admin never sees secret content — only ciphertext
  and metadata

## How the zero-knowledge flow works

1. The payload (UTF-8 text or file bytes) is encrypted with AES-GCM-256 using WebCrypto
   (`src/lib/crypto.ts`).
2. Without password: a random key is generated and exported into the URL fragment
   (`/p/<id>#<base64url>`). The server only receives `{ ciphertext, metadata }`.
3. With password: the key is derived from `PBKDF2(password, salt)`; the fragment
   carries only the salt (`/p/<id>#s=<base64url>`). The password never leaves the browser.
4. Ciphertext format: 12-byte random IV + ciphertext, base64url encoded.
5. File uploads are packed into a binary bundle before encryption:
   `SZK1` magic + JSON manifest (name, type, size, offset per file) + concatenated file
   bytes (`src/lib/bundle.ts`). The viewer unpacks the bundle after decryption.

The viewer page `/p/<id>` first peeks the secret's metadata (`?peek=1`, non-consuming),
asks for confirmation when it is burn-after-read, then fetches the ciphertext, decrypts
locally and removes the fragment from the address bar afterwards. Password-protected
secrets are only fetched once the password is submitted — the password screen carries the
burn-after-read warning, so backing out never destroys an unread secret. Fetches are
deduplicated per page session (`src/lib/api.ts`), so React Strict Mode's double-invoked
effects in dev cannot consume a burn-after-read secret twice.

## API

- `POST /api/pastes` — store a secret
  `{ ciphertext, kind, ttlSeconds, destroyAfterRead, passwordProtected }`
  → `{ id, deleteToken }` (`deleteToken` is returned once; the server stores only its SHA-256)
- `GET /api/pastes/:id` — returns the secret once (atomically deletes it when
  `destroyAfterRead` is set); `404` when expired or unknown
- `GET /api/pastes/:id?peek=1` — metadata-only lookup (`kind`, `passwordProtected`,
  `destroyAfterRead`) that does not consume the secret; used by the viewer to ask for
  confirmation before a burn-after-read secret is opened
- `DELETE /api/pastes/:id` — revokes the secret early; requires the `x-delete-token` header
  → `204` on success, `404` when unknown or token mismatches
- Admin endpoints (`404` while `ADMIN_TOKEN` is unset, `401` without a valid session):
  `POST /api/admin/login` (`{ token }` → HttpOnly session cookie; `429` when rate limited),
  `POST /api/admin/logout`, `GET /api/admin/secrets` (`{ storage, items }`),
  `DELETE /api/admin/secrets/:id` (revoke without a delete token), `POST /api/admin/prune`
  (delete expired rows → `{ removed }`)
- All endpoints are rate limited per IP (`429` + `Retry-After`)

Storage lives in `src/lib/store.ts`: PostgreSQL when `DATABASE_URL` is set (table `pastes`,
created on first use, expired rows pruned opportunistically) and an in-memory `Map` fallback
for local development. The store only ever sees ciphertext.

## Project structure

```
src/
├── app/
│   ├── layout.tsx              # Root layout: AntdRegistry + Providers
│   ├── page.tsx                # "/" create page
│   ├── p/[id]/page.tsx         # "/p/<id>" viewer page
│   ├── admin/page.tsx          # "/admin" admin panel
│   ├── api/pastes/route.ts     # POST: store a secret
│   ├── api/pastes/[id]/route.ts# GET: consume a secret
│   ├── api/admin/              # login/logout, list/delete secrets, prune
│   └── not-found.tsx
├── components/
│   ├── providers.tsx           # ConfigProvider (theme + locale) + antd App
│   └── file-preview.tsx        # Preview cards: image / video / audio / ZIP / text
├── features/
│   ├── create/create-secret.tsx # Create form: mode toggle, input, settings
│   ├── view/secret-viewer.tsx   # Viewer: fetch, decrypt, password prompt
│   └── admin/admin-panel.tsx    # Admin dashboard (stats, secret list, actions)
├── lib/
│   ├── bundle.ts               # Multi-file bundle pack/unpack (SZK1)
│   ├── cloud-save.ts           # Save-to-cloud: Google Drive + Dropbox (client-side OAuth)
│   ├── crypto.ts               # WebCrypto helpers (AES-GCM, PBKDF2)
│   ├── metadata.ts             # Metadata stripping (JPEG/PNG/WebP/PDF/MP3)
│   ├── paste-payload.ts        # Paste envelope (markdown flag, plain-text fallback)
│   ├── repost.ts               # In-memory repost handoff (viewer → create form)
│   ├── zip.ts                  # Minimal ZIP reader + writer (index, create)
│   ├── api.ts                  # Typed fetch client
│   ├── admin-api.ts            # Admin fetch client
│   ├── admin-auth.ts           # Admin token/session helpers (server only)
│   ├── rate-limit.ts           # In-memory fixed-window rate limiter
│   └── store.ts                # Server-side store (PostgreSQL, in-memory fallback)
└── theme/theme.ts              # antd design tokens
```

## Scripts

| Command             | Description                         |
| ------------------- | ----------------------------------- |
| `npm run dev`       | Start the dev server (Turbopack)    |
| `npm run build`     | Create a production build           |
| `npm run start`     | Serve the production build          |
| `npm run lint`      | Run ESLint (flat config, ESLint 10) |
| `npm run typecheck` | Run `tsc --noEmit`                  |


# Screenshots
![Paste images](image.png)
![Share files](image-1.png)
![Preview files](image-2.png)