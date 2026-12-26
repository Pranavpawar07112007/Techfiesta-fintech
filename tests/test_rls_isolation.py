"""Two-user Supabase Row Level Security (RLS) isolation penetration test.

Never relies on Supabase's SQL Editor (which bypasses RLS).
Authenticates two real Supabase Auth users (User A and User B), inserts data as
User A, and verifies User B receives 0 rows on SELECT and affects 0 rows on
UPDATE and DELETE via both PostgREST (user JWT) and FastAPI GET /api/v1/transactions.

Skips cleanly with a clear notice if the required env vars are not configured.
"""

from __future__ import annotations

import os
from pathlib import Path
import sys
import uuid

from fastapi.testclient import TestClient
import pytest
from supabase import ClientOptions, create_client

_BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

REQUIRED_ENV_VARS = (
    "SUPABASE_URL",
    "SUPABASE_ANON_KEY",
    "TEST_USER_A_EMAIL",
    "TEST_USER_A_PASSWORD",
    "TEST_USER_B_EMAIL",
    "TEST_USER_B_PASSWORD",
)


def _missing_env() -> list[str]:
    return [k for k in REQUIRED_ENV_VARS if not os.getenv(k)]


@pytest.mark.skipif(
    bool(_missing_env()),
    reason=f"RLS integration test skipped; unset env vars: {', '.join(_missing_env())}",
)
def test_two_user_rls_isolation() -> None:
    supabase_url = os.environ["SUPABASE_URL"]
    anon_key = os.environ["SUPABASE_ANON_KEY"]

    def _sign_in(email: str, password: str) -> tuple[str, str]:
        client = create_client(
            supabase_url,
            anon_key,
            options=ClientOptions(auto_refresh_token=False, persist_session=False),
        )
        auth = client.auth.sign_in_with_password({"email": email, "password": password})
        assert auth.session is not None and auth.user is not None
        return auth.user.id, auth.session.access_token

    def _scoped_client(token: str):
        c = create_client(
            supabase_url,
            anon_key,
            options=ClientOptions(auto_refresh_token=False, persist_session=False),
        )
        c.postgrest.auth(token)
        return c

    user_a_id, token_a = _sign_in(os.environ["TEST_USER_A_EMAIL"], os.environ["TEST_USER_A_PASSWORD"])
    user_b_id, token_b = _sign_in(os.environ["TEST_USER_B_EMAIL"], os.environ["TEST_USER_B_PASSWORD"])
    assert user_a_id != user_b_id

    client_a = _scoped_client(token_a)
    client_b = _scoped_client(token_b)

    marker = f"RLS-PROBE-{uuid.uuid4().hex[:10]}"
    acc_id: str | None = None
    txn_id: str | None = None

    try:
        # Insert account & transaction strictly as User A
        acc_res = (
            client_a.table("accounts")
            .insert(
                {
                    "user_id": user_a_id,
                    "name": f"Probe Account {marker}",
                    "account_type": "savings",
                    "balance": 50000.0,
                    "currency": "INR",
                }
            )
            .execute()
        )
        assert acc_res.data
        acc_id = str(acc_res.data[0]["id"])

        txn_res = (
            client_a.table("transactions")
            .insert(
                {
                    "user_id": user_a_id,
                    "account_id": acc_id,
                    "description": f"Private {marker}",
                    "merchant_name": marker,
                    "amount": 1234.0,
                    "category": "Transfers & Others",
                    "transaction_type": "expense",
                    "source": "manual",
                }
            )
            .execute()
        )
        assert txn_res.data
        txn_id = str(txn_res.data[0]["id"])

        # User B SELECT via PostgREST must return 0 rows owned by User A
        b_txns = client_b.table("transactions").select("*").eq("id", txn_id).execute()
        assert b_txns.data == []

        b_accs = client_b.table("accounts").select("*").eq("id", acc_id).execute()
        assert b_accs.data == []

        # User B UPDATE / DELETE must affect 0 rows
        b_upd = client_b.table("transactions").update({"amount": 1.0}).eq("id", txn_id).execute()
        assert (b_upd.data or []) == []

        b_del = client_b.table("transactions").delete().eq("id", txn_id).execute()
        assert (b_del.data or []) == []

        # User B via FastAPI GET /api/v1/transactions must NOT see User A's row
        from app.main import app

        api = TestClient(app)
        resp = api.get(
            "/api/v1/transactions",
            headers={"Authorization": f"Bearer {token_b}"},
        )
        assert resp.status_code == 200
        returned_ids = {row["id"] for row in resp.json().get("transactions", [])}
        assert txn_id not in returned_ids
    finally:
        # Clean up test fixtures as User A
        if txn_id:
            client_a.table("transactions").delete().eq("id", txn_id).eq("user_id", user_a_id).execute()
        if acc_id:
            client_a.table("accounts").delete().eq("id", acc_id).eq("user_id", user_a_id).execute()
