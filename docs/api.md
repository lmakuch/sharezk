# API

All endpoints are rate limited per IP (`429` + `Retry-After`). The client IP is
read from the rightmost `X-Forwarded-For` entry (the address the closest
reverse proxy saw); `TRUST_PROXY_HOPS` adjusts how many proxy hops are trusted.
Secret responses are sent with `Cache-Control: no-store`.

## Secrets

- `POST /api/pastes` — store a secret
  - body: `{ ciphertext, kind, ttlSeconds, destroyAfterRead, passwordProtected, maxViews }`
    (`maxViews` = delete after N views; `destroyAfterRead: true` caps it at 1, `null` =
    unlimited)
  - response: `{ id, deleteToken }` (`deleteToken` is returned once; the server stores only
    its SHA-256); `413` when the ciphertext exceeds the configured size limit
- `GET /api/pastes/:id` — returns the secret and counts the view; the last allowed view
  deletes it atomically. Response: `{ ciphertext, kind, passwordProtected,
  destroyedAfterRead, remainingViews }` (`destroyedAfterRead: true` when this read
  destroyed the secret, `remainingViews: null` = unlimited); `404` when expired or unknown
- `GET /api/pastes/:id?peek=1` — metadata-only lookup (`kind`, `passwordProtected`,
  `destroyAfterRead`, `maxViews`) that does not consume the secret; used by the viewer to
  ask for confirmation/credentials before the last allowed view
- `DELETE /api/pastes/:id` — revokes the secret early; requires the `x-delete-token` header
  → `204` on success, `404` when unknown or token mismatches

## Admin

`404` while `ADMIN_TOKEN` is unset, `401` without a valid session.

- `POST /api/admin/login` — `{ token }` → sets the HttpOnly session cookie; `401` on a wrong
  token, `429` when rate limited
- `POST /api/admin/logout` — clears the session cookie
- `GET /api/admin/secrets` — `{ storage, now, items, limits, defaultTheme }` metadata of all
  stored secrets
- `DELETE /api/admin/secrets/:id` — revoke without a delete token (`204` / `404`)
- `POST /api/admin/prune` — delete expired rows → `{ removed }`
- `GET /api/admin/limits` · `PUT /api/admin/limits` — read/update the upload limits
  (`{ maxFileSizeBytes, maxTotalSizeBytes }`, whole bytes between 1 KB and 100 MB, total at
  least as large as a single file)
- `GET /api/admin/theme` · `PUT /api/admin/theme` — read/update the default theme
  (`{ defaultTheme: "light" | "dark" }`)

## Config

- `GET /api/config` — public upload limits (`{ maxFileSizeBytes, maxTotalSizeBytes }`), used
  by the create form before encrypting
