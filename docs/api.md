# API

All endpoints are rate limited per IP (`429` + `Retry-After`).

## Secrets

- `POST /api/pastes` — store a secret
  - body: `{ ciphertext, kind, ttlSeconds, destroyAfterRead, passwordProtected }`
  - response: `{ id, deleteToken }` (`deleteToken` is returned once; the server stores only
    its SHA-256)
- `GET /api/pastes/:id` — returns the secret once (atomically deletes it when
  `destroyAfterRead` is set); `404` when expired or unknown
- `GET /api/pastes/:id?peek=1` — metadata-only lookup (`kind`, `passwordProtected`,
  `destroyAfterRead`) that does not consume the secret; used by the viewer to ask for
  confirmation/credentials before a burn-after-read secret is opened
- `DELETE /api/pastes/:id` — revokes the secret early; requires the `x-delete-token` header
  → `204` on success, `404` when unknown or token mismatches

## Admin

`404` while `ADMIN_TOKEN` is unset, `401` without a valid session.

- `POST /api/admin/login` — `{ token }` → sets the HttpOnly session cookie; `401` on a wrong
  token, `429` when rate limited
- `POST /api/admin/logout` — clears the session cookie
- `GET /api/admin/secrets` — `{ storage, now, items }` metadata of all stored secrets
- `DELETE /api/admin/secrets/:id` — revoke without a delete token (`204` / `404`)
- `POST /api/admin/prune` — delete expired rows → `{ removed }`
