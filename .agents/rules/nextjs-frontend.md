---
trigger: glob
globs: "src/**/*.ts, src/**/*.tsx"
description: "Next.js App Router, @supabase/ssr auth, Realtime cleanup, and Recharts standards."
---

# Next.js Frontend Standards (FinSaathi FT-05)

- Use `@supabase/ssr` exclusively — NEVER `@supabase/auth-helpers-nextjs`, `firebase/*`, or `@genkit-ai/*`.
- Next.js is `15.3.8`: keep session refresh in `src/middleware.ts` delegating to `updateSession()` in `src/lib/supabase/middleware.ts`.
- In `src/lib/supabase/middleware.ts`, call `await supabase.auth.getClaims()` immediately after `createServerClient()` with zero code between them.
- Preserve every cookie from `supabaseResponse` onto redirect responses, and return `supabaseResponse` unmodified on normal requests so rotated auth cookies are never dropped.
- Never bypass auth checks when env vars are missing; allow public routes (`/`, `/login`, `/signup`, `/auth`) to render and fail closed on protected routes by redirecting to `/login`.
- In Realtime hooks (`src/hooks/use-realtime-table.ts`), give each hook instance a unique channel name (`useId()`) and ALWAYS return `() => { void supabase.removeChannel(channel); }` from `useEffect`.
- Never hardcode `localhost:3000` or `localhost:8000` in `src/`; read `process.env.NEXT_PUBLIC_FASTAPI_URL` via `src/lib/api-client.ts`.
- Send `Authorization: Bearer <access_token>` (from `supabase.auth.getSession()`) via `src/lib/api-client.ts`, except `POST /api/v1/ingest/sms-webhook` which uses `X-Webhook-Secret`.
- Do NOT force `Content-Type: application/json` when uploading `FormData` (`apiUpload`).
- Format all INR currency values with `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` (via `formatINR` in `src/lib/supabase/types.ts`).
- Always run `npm run typecheck` explicitly alongside `npm run build`.
