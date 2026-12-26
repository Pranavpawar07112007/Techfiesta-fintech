---
trigger: glob
globs: "backend/**/*.py, ml_training/**/*.py"
description: "FastAPI, Pydantic v2, Supabase RLS, and lightweight CPU-only Python ML standards."
---

# Python Backend & ML Standards (FinSaathi FT-05)

- Use Pydantic v2 schemas in `backend/app/schemas/contracts.py` matching `docs/api-contract.json` exactly.
- Verify Supabase JWTs locally via `PyJWKClient` (ES256/RS256, optional HS256 fallback) — NEVER call `supabase.auth.get_user()` on every request.
- Use `client.postgrest.auth(user.access_token)` for all user-scoped CRUD so Postgres RLS enforces tenant isolation; reserve `service_role` strictly for `X-Webhook-Secret`-authenticated SMS webhook ingestion.
- Wrap CPU-bound ML fits/inference in `asyncio.to_thread(...)`.
- Keep total container memory under 512 MB: NO `prophet`, `cmdstanpy`, `torch`, or DistilBERT loaded by default.
- Enforce cold-start guardrails (`< 21` days history falls back to mean/variance bands) and emit zero `NaN` or `Inf` values in JSON responses.
- Always call `scrub_pii()` before storing narrations or sending context to Gemini.
- Configure River ADWIN with `clock=1, delta=0.01, min_window_length=5, grace_period=10`.
