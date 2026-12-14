# Deploying the situation room on Vercel

The app runs as **two Vercel projects** from this one repository:

| Project | Root Directory | What it is |
| --- | --- | --- |
| `pdp-situation-room-api` | `backend` | FastAPI (Python 3.13), one Vercel Function (`app/main.py`, detected automatically; also pinned in `pyproject.toml` `[tool.vercel] entrypoint`) |
| `pdp-situation-room-web` | `frontend` | Next.js site: agent app `/agent`, admin `/admin` |

Vercel functions have **no lasting disk**, so production uses:

- **Postgres** — Neon, added from the Vercel Marketplace (Storage → Neon). Not SQLite.
- **Private Vercel Blob store** — evidence photos, videos and voice notes. Files are written once (never overwritten) and are readable only through the API.
- **Redis (recommended)** — Upstash from the Vercel Marketplace, so rate limits and live updates are shared across function instances.

The API refuses to start on Vercel if `DATABASE_URL` is SQLite or `EVIDENCE_STORE` is not `vercel-blob`.

## Plan: Pro, not Hobby

- Hobby is for personal, non-commercial use.
- Hobby caps a request at **4.5 MB**; original sheet photos and videos are larger. Pro allows **up to 20 MiB** with the opt-in below (our limit is 15 MB).

If you must start on Hobby, set `EVIDENCE_MAX_BYTES=4400000` (API) and `NEXT_PUBLIC_EVIDENCE_MAX_BYTES=4400000` (web): the app will then refuse larger files at pick time instead of failing to upload them.

## One-time setup

1. **Log in:** `vercel login`
2. **API project:**
   ```bash
   cd backend
   vercel link            # create "pdp-situation-room-api"
   ```
   In the dashboard for this project:
   - Storage → create **Neon Postgres**, connect it (adds `DATABASE_URL`). Use the **pooled** connection string.
   - Storage → create a **Blob** store with access **Private**, connect it (adds the Blob credentials).
   - (Recommended) Storage → **Upstash Redis**, connect it, and set `REDIS_URL` to its `rediss://` URL.
   - Settings → Functions → **Fluid compute on**, Function CPU **Performance** (Pro), then add `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`.
   - Settings → Environment Variables (Production):

     | Variable | Value |
     | --- | --- |
     | `APP_ENV` | `production` |
     | `SECRET_KEY` | 48+ random characters (`python -c "import secrets;print(secrets.token_urlsafe(48))"`) |
     | `EVIDENCE_STORE` | `vercel-blob` |
     | `CORS_ORIGINS` | the web project's URL, e.g. `https://pdp-situation-room-web.vercel.app` |
     | `ADMIN_BOOTSTRAP_USERNAME` / `ADMIN_BOOTSTRAP_PASSWORD` | first admin account (created on deploy) |
     | `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | `2` / `3` (serverless: keep pools small) |
     | `SEED_DEMO_IF_EMPTY` | `0` |
     | `TRUSTED_PROXY_HOPS` | `1` |
     | `RATE_LIMIT_ROOM_PER_MINUTE` | `600` (per staff user; raise it if many room screens share one account) |
     | `PRINCIPAL_JWT_EXPIRE_HOURS` | `16` (the candidate's screen stays signed in all day) |

3. **Web project:**
   ```bash
   cd frontend
   vercel link            # create "pdp-situation-room-web"
   ```
   Environment Variables (Production):

   | Variable | Value |
   | --- | --- |
   | `NEXT_PUBLIC_API_URL` | the API project's URL, e.g. `https://pdp-situation-room-api.vercel.app` |
   | `NEXT_PUBLIC_SITE_URL` | the web project's URL |
   | `NEXT_PUBLIC_EVIDENCE_MAX_BYTES` | `15728640` (Pro) or `4400000` (Hobby) |
   | `NEXT_PUBLIC_ROOM_POLL_MS` | `15000` (how often room screens poll; every open screen costs the database a few queries per poll) |

## Deploying

```bash
cd backend  && vercel deploy --prod   # API first: runs migrations + Jigawa seed
cd frontend && vercel deploy --prod
```

On a **production** API deploy the build step (`scripts/vercel_build.py`) runs `alembic upgrade head` and `python -m app.bootstrap` (Jigawa geography, first admin). Preview deploys never touch the database. Set `MIGRATE_ON_BUILD=0` to skip it.

After the first deploy, open `<web URL>/admin`, sign in with the bootstrap admin, create the `desk` and `principal` accounts with `python -m app.admin create-user` (run locally against the production `DATABASE_URL`), then follow the README's "Situation room (Jigawa)" steps (election day, races, agent import). Agents install the app from `<web URL>/agent` in Chrome on Android (HTTPS is required for install, offline use and location).

## Checks after deploying

- `<api URL>/healthz` → `{"status":"ok"}`; `<api URL>/readyz` → database `ok`.
- Sign in as a test agent on a phone, send a check-in, take a sheet photo, and confirm the report appears in the live feed at `/room` within about 15 s.
- Open `/principal` signed in as the principal account and confirm it shows "PDP agent reports — unofficial" and no agent names or phone numbers.
- Upload a photo over 4.5 MB to confirm the large-body opt-in is active (a 413 means it is not).
