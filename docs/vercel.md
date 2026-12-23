# Deploy to Vercel

Vercel runs sharezk as serverless Next.js functions. Two things matter there:

- **PostgreSQL is required** (`DATABASE_URL`). The in-memory fallback is per process — on
  serverless, requests hit different instances and secrets would randomly 404. Configure
  PostgreSQL *before* the first request (the `pastes` table is created on first use).
- **Keep files small**: Vercel caps request/response bodies at 4.5 MB, so a stored secret
  can be at most ~3.3 MB of raw content (base64url expands by 4/3) plus GCM overhead.
  Larger uploads fail with HTTP 413. Text pastes and small files work fine.

## Steps (dashboard)

1. Push this repository to GitHub and open [vercel.com/new](https://vercel.com/new) →
   import `lmakuch/sharezk`.

> **Note:** the README's *Deploy with Vercel* button uses Vercel's clone flow — it creates
> a **copy** of the repository in your account. If you already own `lmakuch/sharezk`, it
> fails with `A repository named "sharezk" already exists`. In that case skip the button
> and import the existing repository directly via [vercel.com/new](https://vercel.com/new)
> → *Import Git Repository*, so the Vercel project tracks your repo and every push deploys.
2. Add a PostgreSQL database: *Storage* → *Create Database* → **Neon** (Marketplace free
   tier). The integration sets `DATABASE_URL` for the project automatically. If you wire a
   database manually, set `DATABASE_URL` to the **pooled** connection string
   (`...-pooler...` host) — serverless functions open short-lived pools.
3. Optional environment variables:
   - `ADMIN_TOKEN` — enables `/admin` (long random string)
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_DROPBOX_APP_KEY` — build-time, show the
     *Save to cloud* buttons. Add the deployment domain to the OAuth apps (Google
     authorized JavaScript origin `https://<domain>`, Dropbox redirect URI
     `https://<domain>/dropbox-callback`). Changing them requires a redeploy.
   - Do **not** set `NEXT_OUTPUT_STANDALONE` — that is Docker-only.
4. Deploy. The first request creates the `pastes` table; check
   `https://<domain>/api/health` → `{"ok":true}`.

## Steps (CLI)

```bash
npm i -g vercel
vercel login
vercel link
vercel env add DATABASE_URL production
vercel env add ADMIN_TOKEN production   # optional
vercel --prod
```

## Notes

- Rate limits are in-memory per function instance — good enough for a demo, not a hard
  quota across the deployment.
- Burn-after-read still works: the atomic `DELETE … RETURNING` runs against PostgreSQL.
- The Dockerfile/Compose setup is not used on Vercel — Next.js is built natively.
