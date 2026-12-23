# Docker & Docker Hub

## Images

- **App:** `lmakuch/sharezk` — Next.js standalone build on Node 24 Alpine, runs as non-root,
  health check on `GET /api/health` (every 30 s, start period 15 s)
- **Database:** `postgres:17-alpine` via `docker-compose.yml` (named volume `sharezk-db`)

## Run with docker run

Single container using the in-memory store (secrets vanish on restart):

```bash
docker run -d --name sharezk -p 3000:3000 lmakuch/sharezk
```

With PostgreSQL — create a network and run both containers:

```bash
docker network create sharezk
docker run -d --name sharezk-db --network sharezk \
  -e POSTGRES_USER=sharezk -e POSTGRES_PASSWORD=sharezk -e POSTGRES_DB=sharezk \
  -v sharezk-db:/var/lib/postgresql/data postgres:17-alpine
docker run -d --name sharezk --network sharezk -p 3000:3000 \
  -e DATABASE_URL=postgres://sharezk:sharezk@sharezk-db:5432/sharezk \
  -e ADMIN_TOKEN=change-me \
  lmakuch/sharezk
```

`ADMIN_TOKEN` enables `/admin`. `NEXT_PUBLIC_*` values are inlined at build time and
cannot be passed with `docker run -e` — use the Compose build or a published image that
was built with them.

## Run with Compose

Build locally and start app + PostgreSQL:

```bash
docker compose up --build -d
```

Use a published image instead:

```bash
docker compose pull
docker compose up -d
```

Open http://localhost:3000 (or `http://localhost:$APP_PORT`).

### Compose variables

Set them in the shell or in a `.env` file next to `docker-compose.yml`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_PORT` | `3000` | Host port for the app |
| `ADMIN_TOKEN` | – | Enables `/admin` (unset → panel disabled) |
| `SHAREZK_IMAGE` | `lmakuch/sharezk` | Image repository to build/pull |
| `SHAREZK_TAG` | `latest` | Image tag to build/pull |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | – | Build arg: Google Drive *Save to cloud* |
| `NEXT_PUBLIC_DROPBOX_APP_KEY` | – | Build arg: Dropbox *Save to cloud* |

`DATABASE_URL` is wired inside Compose (`postgres://sharezk:sharezk@db:5432/sharezk`); the
app waits for the DB health check and creates the `pastes` table on first use.

Check container health:

```bash
docker inspect --format '{{.State.Health.Status}}' $(docker compose ps -q app)
```

## Push to Docker Hub

One-time login (use a Docker Hub access token with *Read & Write*):

```bash
docker login -u lmakuch
```

Build and push a version manually (tags come from Compose's `image:`):

```bash
SHAREZK_TAG=1.0.0 docker compose build
docker push lmakuch/sharezk:1.0.0
docker tag lmakuch/sharezk:1.0.0 lmakuch/sharezk:latest
docker push lmakuch/sharezk:latest
```

Or without Compose:

```bash
docker build -t lmakuch/sharezk:1.0.0 -t lmakuch/sharezk:latest .
docker push lmakuch/sharezk:1.0.0
docker push lmakuch/sharezk:latest
```

### Automated releases (GitHub Actions)

`.github/workflows/docker-publish.yml` builds `linux/amd64` + `linux/arm64` and pushes on
version tags:

```bash
git tag v1.0.0
git push origin v1.0.0
```

It publishes `1.0.0`, `1.0` and `latest`. A manual `workflow_dispatch` run pushes `latest`.

Requirements in the GitHub repository settings:

- Secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` (access token with *Read & Write*)
- Optional repository variables (build-time, inlined into the client):
  `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_DROPBOX_APP_KEY`
