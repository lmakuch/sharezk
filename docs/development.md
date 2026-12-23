# Development

## Project structure

```
src/
├── app/
│   ├── layout.tsx              # Root layout: AntdRegistry + Providers
│   ├── page.tsx                # "/" create page
│   ├── p/[id]/page.tsx         # "/p/<id>" viewer page
│   ├── admin/page.tsx          # "/admin" admin panel
│   ├── api/pastes/route.ts     # POST: store a secret
│   ├── api/pastes/[id]/route.ts# GET / peek / delete a secret
│   ├── api/config/route.ts     # GET: public upload limits
│   ├── api/admin/              # login/logout, secrets, limits, theme, prune
│   ├── api/health/route.ts     # GET: container health probe
│   ├── error.tsx               # Error boundary for unexpected failures
│   └── not-found.tsx
├── components/
│   ├── providers.tsx           # ConfigProvider (theme + locale) + antd App
│   ├── github-link.tsx         # Fixed GitHub icon linking to the repo
│   ├── theme-toggle.tsx        # Light/dark mode switch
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
│   ├── config.ts               # Public limits fetch (client)
│   ├── admin-api.ts            # Admin fetch client
│   ├── admin-auth.ts           # Admin token/session helpers (server only)
│   ├── limits.ts               # Shared upload limits + validation
│   ├── link-fragment.ts        # Share-link fragment parsing (key/salt recovery)
│   ├── share.ts                # Web Share API helpers
│   ├── theme-mode.ts           # Light/dark mode store + theme validation
│   ├── rate-limit.ts           # In-memory fixed-window rate limiter
│   └── store.ts                # Server-side store (PostgreSQL, in-memory fallback)
├── theme/theme.ts              # antd design tokens
e2e/                            # Playwright end-to-end specs
```

Unit tests live next to the code (`src/lib/*.test.ts`, Vitest); end-to-end specs live in
`e2e/` and use the config in `playwright.config.ts` (builds and serves on port 3100).

## Scripts

| Command             | Description                         |
| ------------------- | ----------------------------------- |
| `npm run dev`       | Start the dev server (Turbopack)    |
| `npm run build`     | Create a production build           |
| `npm run start`     | Serve the production build          |
| `npm run lint`      | Run ESLint (flat config, ESLint 10) |
| `npm run typecheck` | Typecheck (next typegen + tsc)      |
| `npm test`          | Run the unit tests (Vitest)         |
| `npm run test:e2e`  | Run the Playwright E2E tests        |

## Configuration

Copy `.env.example` to `.env.local` and adjust — see the table in the
[README](../README.md#configuration).

## Docker

`docker compose up --build` starts the app on port 3000 and `postgres:17-alpine` with a
named volume (`sharezk-db`). Compose variables, health checks and Docker Hub publishing:
[docker.md](docker.md).
