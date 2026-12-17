# Sweety Website / Admin Console (`website/`)

Standalone Next.js App Router administrative dashboard and web console for trust, safety, live room operations, gift management, and audit logs. Communicates exclusively with `backend/` over HTTP APIs (`NEXT_PUBLIC_API_URL`) and WebSockets (`NEXT_PUBLIC_WS_URL`) for the Sweety social voice platform.

## Stack

- **Framework:** Next.js `16` (App Router), React `19`, TypeScript `6.0`
- **Data Fetching:** `@tanstack/react-query`
- **Validation & Icons:** Zod, `lucide-react`