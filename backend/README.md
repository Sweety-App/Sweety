# Sweety Backend (`backend/`)

Standalone Node.js + Fastify + TypeScript API server, WebSocket gateway, LiveKit token/webhook coordinator, and PostgreSQL (`pg`) persistence layer for the Sweety social voice platform. Runs independently of `android-app/` and `website/`.

## Stack

- **Runtime:** Node.js `22+`, TypeScript `6.0` (`NodeNext`)
- **HTTP Framework:** Fastify `5` (`@fastify/cors`, `@fastify/multipart`, `@fastify/rate-limit`)
- **Validation & Auth:** Zod, `jose` JWTs, native `crypto`, `firebase-admin` ID token verification
- **Database:** PostgreSQL (`pg` native driver, raw parameterized SQL, advisory-locked migrations, zero ORM)
- **Object Storage:** Local disk provider (`STORAGE_PROVIDER=local`) or AWS SigV4 S3/MinIO/R2 (`STORAGE_PROVIDER=s3`)

## Installation

```powershell
cd backend
pnpm install
```

_(Also compatible with `npm install` because there are zero workspace dependencies.)_

## Environment Configuration

Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

Required variables: `DATABASE_URL`, `JWT_ACCESS_SECRET` (min 16 chars), `JWT_REFRESH_SECRET` (min 16 chars).  
In production (`NODE_ENV=production`), `OTP_PROVIDER=dev` and `STORAGE_PROVIDER=local` are rejected at startup.

## Database & Migrations

**Option A — Built-in local PostgreSQL 17 (no Docker/WSL2 needed):**

```powershell
pnpm db:dev
```

This boots PostgreSQL on `localhost:5432`, provisions the local database (`cadence` by default for `.pgdata` compatibility), and applies migrations automatically.

**Option B — Docker Compose:**

```powershell
docker compose up -d
pnpm db:migrate
```

## Development, Testing & Production

| Command                             | Purpose                                                             |
| :---------------------------------- | :------------------------------------------------------------------ |
| `pnpm dev`                          | Start Fastify dev server with `tsx watch` (`http://localhost:4000`) |
| `pnpm db:dev`                       | Start local persistent PostgreSQL 17 (`localhost:5432`) and migrate |
| `pnpm db:migrate`                   | Run forward-only SQL migrations in `src/database/migrations/`       |
| `pnpm typecheck`                    | Run `tsc --noEmit`                                                  |
| `pnpm lint`                         | Run ESLint                                                          |
| `pnpm format` / `pnpm format:check` | Format or verify formatting with Prettier                           |
| `pnpm test`                         | Run Vitest + Embedded PostgreSQL 17 integration tests               |
| `pnpm build`                        | Compile TypeScript into `dist/`                                     |
| `pnpm start`                        | Run compiled production server (`dist/server.js`)                   |

## Deployment

1. Provision PostgreSQL 16/17, S3-compatible object storage, and LiveKit server.
2. Configure production env vars (`NODE_ENV=production`, `OTP_PROVIDER=firebase` or `sms`, `STORAGE_PROVIDER=s3`, `CORS_ORIGINS`).
3. Run `pnpm build`, apply SQL migrations with `pnpm db:migrate`, and start with `pnpm start`.
4. Probe `GET /health/live` and `GET /health/ready` for load-balancer readiness.
