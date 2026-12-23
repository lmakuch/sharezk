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
│   ├── api/admin/              # login/logout, list/delete secrets, prune
│   ├── api/health/route.ts     # GET: container health probe
│   └── not-found.tsx
├── components/
│   ├── providers.tsx           # ConfigProvider (theme + locale) + antd App
│   ├── github-link.tsx         # Fixed GitHub icon linking to the repo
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
| `npm test`          | Run the unit tests (Vitest)         |

## Configuration

Copy `.env.example` to `.env.local` and adjust — see the table in the
[README](../README.md#configuration).

## Docker

`docker compose up --build` starts the app on port 3000 and `postgres:17-alpine` with a
named volume (`sharezk-db`). Compose variables, health checks and Docker Hub publishing:
[docker.md](docker.md).
