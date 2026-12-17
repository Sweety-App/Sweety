# Sweety Backend (`backend/`)

Standalone Node.js + Fastify + TypeScript API server, WebSocket gateway, LiveKit token/webhook coordinator, and PostgreSQL (`pg`) persistence layer for the Sweety social voice platform. Runs independently of `android-app/` and `website/`.

## Stack

- **Runtime:** Node.js `22+`, TypeScript `6.0` (`NodeNext`)
- **HTTP Framework:** Fastify `5` (`@fastify/cors`, `@fastify/multipart`, `@fastify/rate-limit`)
- **Validation & Auth:** Zod, `jose` JWTs, native `crypto`, `firebase-admin` ID token verification
- **Database:** PostgreSQL (`pg` native driver, raw parameterized SQL, advisory-locked migrations, zero ORM)
- **Object Storage:** Local disk provider (`STORAGE_PROVIDER=local`) or AWS SigV4 S3/MinIO/R2 (`STORAGE_PROVIDER=s3`)


## Database & Migrations

**Option A — Built-in local PostgreSQL 17:**
**Option B — Docker Compose:**


