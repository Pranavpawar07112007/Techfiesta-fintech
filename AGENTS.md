# FinSaathi (FT-05) Workspace Rules & Ownership Guide

FinSaathi is a privacy-conscious, local-first Personal Financial Health & Cash-Flow Copilot for Indian INR/UPI users built with **Next.js 15.3.8 App Router + `@supabase/ssr` + Supabase PostgreSQL (RLS + Realtime) + Python FastAPI + 6 CPU-only ML models**.

## Active Pruned Routes (10 Total — ONLY These)

- Public / Auth (3): `/`, `/login`, `/signup` (plus `/auth/callback` for OAuth/PKCE code exchange)
- Authenticated FT-05 (7):
  - `/dashboard` — Financial health score (0–100), ADWIN drift banner, 60-day forecast preview, upcoming bills
  - `/accounts` — Zero-license ingestion hub (ReBIT AA v2.0 sandbox, Gmail alert sync, live Android SMS webhook) + liquidity buffer config
  - `/transactions` — Realtime ledger, PII-scrubbed narrations, 3-tier auto-categorization, 1-click Tier-1 rule learning, PDF math proof
  - `/subscriptions` — Statistical recurring-payment detection (cadence + `CV < 5%` stability badges)
  - `/analytics` — Income/expense breakdowns, 60-day P10/P50/P90 forecast chart, ADWIN lifestyle-creep & Z-score anomaly panel
  - `/simulator` — Interactive What-If Scenario Simulator (new in Prompt 17)
  - `/chatbot` — Unified tool-grounded Gemini AI Advisor (absorbs pruned `/advice`)

## Permanently Pruned Routes (DO NOT Import or Recreate)

`/stock-market`, `/investments`, `/tax-center`, `/achievements`, `/goals`, `/debts`, `/budgets`, `/advice`, `/profile`, `/settings`

## Strict Write-Ownership Boundaries

| Teammate | Branch | Exclusive Write Folders |
| --- | --- | --- |
| **Pranav (ML Lead / Repo Owner)** | `main` (Stage 1 & 3), `feat/ml-engine` | `backend/app/ml/`, `ml_training/` |
| **Durvesh (Backend Core & DB)** | `feat/backend-core` | `backend/supabase/`, `backend/app/core/`, `backend/app/schemas/`, `backend/app/routers/{accounts,transactions,subscriptions,ml}.py`, `backend/app/main.py`, `backend/Dockerfile`, `backend/requirements.txt` |
| **Shreejit (Backend Ingestion & QA)** | `feat/backend-ingest` | `backend/app/ingestion/`, `backend/app/routers/ingest.py`, `tests/` |
| **Sarthak (Frontend Auth & Core Ledger)** | `feat/frontend-core` (currently `sarthak/frontend-ai`) | `src/lib/supabase/`, `src/lib/api-client.ts`, `src/hooks/`, `src/middleware.ts`, `src/app/layout.tsx`, `src/app/auth/callback/`, `src/app/{login,signup,accounts,transactions,subscriptions}/`, `src/components/{header.tsx,link-account-dialog.tsx,forgot-password-dialog.tsx}`, `src/components/accounts/`, `src/components/dashboard/sidebar.tsx`, `src/components/transactions/` |
| **Ved (AI Advisor, What-If & Predictive UI)** | `feat/advisor-whatif` | `backend/app/agent/`, `backend/app/routers/chat.py`, `src/app/{chatbot,simulator,analytics,dashboard}/`, `src/components/analytics/`, `src/components/dashboard/financial-health-report.tsx` |

## Non-Negotiable Invariants

1. **NEVER** import `firebase/*`, `genkit`, or `@genkit-ai/*`.
2. **NEVER** send unmasked Indian account numbers, card digits, UPI VPAs, UTR/Ref IDs, or 10-digit mobile numbers to Gemini — always call `scrub_pii()` first.
3. **NEVER** call `supabase.auth.get_user()` on every FastAPI request; verify JWT locally via `PyJWKClient`.
4. **NEVER** use `SUPABASE_SERVICE_ROLE_KEY` for normal user CRUD or expose it in frontend code; call `client.postgrest.auth(user.access_token)` so Postgres RLS enforces tenant isolation.
5. **ALWAYS** check `@docs/api-contract.json` before changing any request/response payload or path.

## Sarthak-Specific Setup Notes

- Next.js version is **`15.3.8`**: use `src/middleware.ts` (NOT `src/proxy.ts`).
- `next.config.ts` has `typescript.ignoreBuildErrors: true`; always run `npm run typecheck` explicitly in addition to `npm run build`.
- Frontend env vars live in `.env.local` (never commit): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_FASTAPI_URL`.
- Never bypass auth in `src/middleware.ts`; when Supabase env vars are missing/placeholders, public pages render safely while protected routes fail closed and redirect to `/login`.
- Real Node legacy packages still listed in `package.json` for Stage 3 cleanup (Prompt 19): `firebase`, `genkit`, `@genkit-ai/firebase`, `@genkit-ai/google-genai`, `@genkit-ai/next`, `genkit-cli`.
