# Sweety Website / Admin Console (`website/`)

Standalone Next.js App Router administrative dashboard and web console for trust, safety, live room operations, gift management, and audit logs. Communicates exclusively with `backend/` over HTTP APIs (`NEXT_PUBLIC_API_URL`) and WebSockets (`NEXT_PUBLIC_WS_URL`) for the Sweety social voice platform.

## Stack

- **Framework:** Next.js `16` (App Router), React `19`, TypeScript `6.0`
- **Data Fetching:** `@tanstack/react-query`
- **Validation & Icons:** Zod, `lucide-react`

## Installation

```powershell
cd website
pnpm install
```

_(Compatible with `npm install` as well; zero shared workspace packages.)_

## Environment Configuration

Copy `.env.example` to `.env.local`:

```powershell
Copy-Item .env.example .env.local
```

- `NEXT_PUBLIC_API_URL` — Backend HTTP origin (`http://localhost:4000` locally)
- `NEXT_PUBLIC_WS_URL` — Backend WebSocket endpoint (`ws://localhost:4000/ws`)

## Development, Testing & Production

| Command                             | Purpose                                           |
| :---------------------------------- | :------------------------------------------------ |
| `pnpm dev`                          | Run Next.js dev server on `http://localhost:3001` |
| `pnpm typecheck`                    | Run `tsc --noEmit`                                |
| `pnpm lint`                         | Run ESLint                                        |
| `pnpm format` / `pnpm format:check` | Format or check Prettier formatting               |
| `pnpm test`                         | Run Vitest route/client unit tests                |
| `pnpm build`                        | Create production Next.js build                   |
| `pnpm start`                        | Start production Next.js server on port `3001`    |

## Deployment

1. Set `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL` to your deployed `backend/` HTTPS/WSS domain.
2. Run `pnpm install && pnpm build`.
3. Deploy via Node (`pnpm start`) or any Next.js host (Vercel, Cloud Run, Docker) independently of `backend/` and `android-app/`.
