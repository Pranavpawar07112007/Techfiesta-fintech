---
name: browser-qa-verify
description: >-
  Run end-to-end Chrome browser QA across FinSaathi's 7 authenticated FT-05
  routes, live SMS webhook Realtime updates, /simulator sliders, /chatbot
  tools_invoked pills, cold-start empty state, and screenshot capture. Use when
  the user asks to verify the live app in the browser or run Prompt 21 QA.
---

# Browser QA Verification (FinSaathi FT-05)

## Prerequisites

- Valid `.env.local` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `NEXT_PUBLIC_FASTAPI_URL`.
- Supabase `backend/supabase/schema.sql` applied with Realtime enabled on `accounts`, `transactions`, and `subscriptions`.
- FastAPI running on `NEXT_PUBLIC_FASTAPI_URL` (`GET /health` returns HTTP 200) and Next.js running on `http://localhost:3000`.
- Chrome remote debugging enabled (`chrome://inspect/#remote-debugging`).

## Checklist

1. **Auth & Redirect**: Open `http://localhost:3000/login`, verify unauthenticated access to `/accounts` redirects to `/login?next=/accounts`, sign in as the seeded test user, and confirm redirect to `/dashboard`.
2. **All 7 Authenticated Routes**: Click through every sidebar link:
   - `/dashboard`
   - `/accounts`
   - `/transactions`
   - `/subscriptions`
   - `/analytics`
   - `/simulator`
   - `/chatbot`
   Fail immediately on any 404, console error, hydration warning, or 401/500 API response.
3. **Pruned Routes Return 404**: Confirm `/budgets`, `/investments`, `/settings`, `/profile`, and `/advice` return 404.
4. **Zero-License Ingestion & Live Realtime**:
   - On `/accounts`, click **Connect Account Aggregator (ReBIT v2.0)** and confirm inserted count + recurring bills appear.
   - Open `/transactions` in a second tab, trigger **Send Test ₹450 Swiggy UPI SMS** on `/accounts`, and verify the PII-scrubbed row (`[MASKED_ACC]`, `[MASKED_VPA]`, `[MASKED_REF]`) appears live on `/transactions` without reloading.
   - Test **Import Bank PDF** with a digital bank statement PDF and verify the green **Math Verified: Opening + Credits - Debits = Closing Balance** badge.
   - Change a transaction category dropdown and verify the toast `"Tier-1 rule learned — future transactions from this merchant will auto-tag"`.
5. **Subscriptions Scan**: On `/subscriptions`, click **Re-Scan Recurring Bills** and confirm cadence, INR amount, stability badge (`CV < 5%`), billing day, and next due date render.
6. **What-If Simulator**: On `/simulator`, click **Car EMI (₹25k) + Goa Trip (₹60k)** and confirm the dashed red simulated P50 line drops visibly on the Recharts chart.
7. **Grounded AI Advisor**: Click **Ask AI Advisor about this scenario**, submit on `/chatbot`, and verify INR-formatted numbers plus visible green `tools_invoked` pills.
8. **Cold-Start Empty State**: Sign up a brand-new user with 0 transactions and verify `/dashboard`, `/analytics`, `/accounts`, `/transactions`, `/subscriptions`, and `/simulator` render clean empty states with zero crashes.
9. **Capture Artifacts**: Save screenshots of `/dashboard`, `/accounts`, `/transactions`, `/simulator`, and `/chatbot`, and confirm `npm run typecheck && npm run build` exit 0.
