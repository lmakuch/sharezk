# sharezk

Zero-knowledge pastebin for text and files — built with Next.js 16 (App Router) and
Ant Design 6.

Share a snippet or a set of files through one link: everything is encrypted in the browser
before it leaves the device, and the decryption key only ever lives in the URL fragment
(`#…`), which browsers never send to the server.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Flmakuch%2Fsharezk&env=DATABASE_URL&envDescription=PostgreSQL%20connection%20string%20(e.g.%20Neon%20pooled%20URL)&envLink=https%3A%2F%2Fvercel.com%2Fmarketplace%2Fstorage)

## Screenshots

| Create paste | Upload files |
| --- | --- |
| ![Create paste](docs/images/create-paste.png) | ![Upload files](docs/images/upload-files.png) |
| Share links | Password-protected sharing |
| ![Share links](docs/images/share-link.png) | ![Password-protected sharing](docs/images/password-protected.png) |
| Fetch files | Admin panel |
| ![Fetch files](docs/images/fetch-files.png) | ![Admin panel](docs/images/admin-panel.png) |
| Image preview | PDF preview |
| ![Image preview](docs/images/preview-image.png) | ![PDF preview](docs/images/preview-pdf.png) |

## Quick start

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Without `DATABASE_URL` an in-memory
store is used (secrets vanish on restart).

Or straight from Docker Hub (same in-memory fallback):

```bash
docker run -d --name sharezk -p 3000:3000 lmakuch/sharezk
```

Or the full stack (app + PostgreSQL) with Compose:

```bash
docker compose up --build
```

## Features

- **Pastes & files** — plain text, source editor or Markdown with live preview; up to 25 MB
  of files (10 MB each) with rich previews
- **Zero-knowledge** — AES-GCM-256 in the browser; the key never reaches the server (Base64 Encoded in URL-Fragment)
- **Password protection** — PBKDF2-SHA-256 (600k iterations); the link carries only the salt
- **Destroy after read** — confirmation before the last open; the link dies afterwards
- **TTL, max views & delete token** — 1 hour to 30 days, capped view counts, revocable
  early via *Delete now*
- **Repost** — re-share decrypted content from a burned link as a fresh secret
- **Save to cloud** — Google Drive / Dropbox, fully client-side OAuth
- **Download all as ZIP** — packed in the browser, no dependencies
- **Metadata stripping** — EXIF/IPTC/XMP/ID3/PDF info removed before encryption
- **Native share & dark mode** — Web Share API on mobile, light/dark theme with an
  admin-configurable default
- **Admin panel** — `/admin`, gated by `ADMIN_TOKEN`: stats, secret metadata (never
  content), editable upload limits and default theme, revoke, prune

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string; unset → in-memory store |
| `ADMIN_TOKEN` | Enables the `/admin` panel; unset → panel disabled |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_MS` | Create limit per IP (default 10 / 60 s) |
| `TRUST_PROXY_HOPS` | Reverse-proxy hops whose `X-Forwarded-For` entries are trusted for the rate-limit client IP (default 1 = rightmost entry; set 0 when exposed directly) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google Drive *Save to cloud* (build-time) |
| `NEXT_PUBLIC_DROPBOX_APP_KEY` | Dropbox *Save to cloud* (build-time) |

See [`.env.example`](.env.example) for details.

## Docs

- [Architecture](docs/architecture.md) — zero-knowledge flow, formats, viewer behavior,
  admin panel, storage
- [API](docs/api.md) — endpoints and payloads
- [Security review](docs/security-review.md) — crafted-paste audit findings, fixes and probes
- [Docker](docs/docker.md) — compose setup, images, Docker Hub publishing
- [Vercel](docs/vercel.md) — serverless deployment (Neon PostgreSQL, limits)
- [Development](docs/development.md) — project structure, scripts

## License

[MIT](LICENSE) © Luca Makuch
