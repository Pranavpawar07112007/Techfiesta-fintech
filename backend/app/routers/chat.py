"""FastAPI router for the tool-grounded AI Advisor (POST /api/v1/chat).

Matches the frozen contract in docs/api-contract.json:
    Request:  {"message": str, "history": [{"user": str, "model": str}]}
    Response: {"reply": str, "tools_invoked": list[str]}

Owner: Ved (Track 5 — AI Advisor, What-If & Predictive UI Lead)
"""

from __future__ import annotations

import asyncio
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.agent.copilot import run_grounded_copilot
from app.core.auth import AuthUser, verify_supabase_jwt  # type: ignore[import-not-found]
from app.core.supabase_client import get_user_supabase  # type: ignore[import-not-found]

EMI_PATTERN = re.compile(
    r"\b(EMI|LOAN|NACH|ACH|BAJAJ|HOME\s*LOAN|CAR\s*LOAN)\b", re.I
)

router = APIRouter(prefix="/api/v1", tags=["AI Advisor"])


class ChatHistoryTurn(BaseModel):
    user: str = ""
    model: str = ""


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    history: list[ChatHistoryTurn] = Field(default_factory=list)


class ChatResponse(BaseModel):
    reply: str
    tools_invoked: list[str]


class SupabaseUserContextLoader:
    """Loads RLS-scoped user data from Supabase for the AI Advisor tools.

    Only reads PII-scrubbed transaction columns (`narration_scrubbed`,
    `merchant_normalized`, `amount`, `txn_type`, `category`, `txn_timestamp`).
    """

    def __init__(self, supabase_client: Any, user_id: str) -> None:
        self._client = supabase_client
        self._user_id = user_id
        self._df_cache: Any = None
        self._profile_cache: dict[str, Any] | None = None
        self._accounts_cache: list[dict[str, Any]] | None = None
        self._subscriptions_cache: list[dict[str, Any]] | None = None

    def _get_profile(self) -> dict[str, Any]:
        if self._profile_cache is None:
            res = (
                self._client.table("profiles")
                .select("currency, monthly_income_estimate, liquidity_buffer_target")
                .eq("id", self._user_id)
                .maybe_single()
                .execute()
            )
            self._profile_cache = res.data or {}
        return self._profile_cache

    def _get_accounts(self) -> list[dict[str, Any]]:
        if self._accounts_cache is None:
            res = (
                self._client.table("accounts")
                .select("id, name, account_type, balance, currency")
                .execute()
            )
            self._accounts_cache = res.data or []
        return self._accounts_cache

    def _get_subscriptions(self) -> list[dict[str, Any]]:
        if self._subscriptions_cache is None:
            res = (
                self._client.table("subscriptions")
                .select(
                    "merchant_normalized, cadence, avg_amount, amount_cv, billing_day, next_due_date, status"
                )
                .eq("status", "active")
                .execute()
            )
            rows = res.data or []
            # Tag is_emi per Prompt 5 so Model 6 can compute Debt-to-Income (DTI)
            self._subscriptions_cache = [
                {
                    **row,
                    "is_emi": bool(
                        row.get("is_emi")
                        if "is_emi" in row
                        else EMI_PATTERN.search(str(row.get("merchant_normalized") or ""))
                    ),
                }
                for row in rows
            ]
        return self._subscriptions_cache

    def get_transactions_df(self):
        if self._df_cache is None:
            import pandas as pd

            res = (
                self._client.table("transactions")
                .select(
                    "txn_type, mode, amount, current_balance, merchant_normalized, "
                    "narration_scrubbed, category, is_recurring, txn_timestamp"
                )
                .order("txn_timestamp", desc=False)
                .limit(1000)
                .execute()
            )
            rows = res.data or []
            self._df_cache = pd.DataFrame(rows) if rows else pd.DataFrame(
                columns=[
                    "txn_type",
                    "mode",
                    "amount",
                    "current_balance",
                    "merchant_normalized",
                    "narration_scrubbed",
                    "category",
                    "is_recurring",
                    "txn_timestamp",
                ]
            )
        return self._df_cache

    def get_health_inputs(self) -> dict[str, Any]:
        """Return kwargs matching Prompt 8's compute_health_score_from_df."""
        accounts = self._get_accounts()
        profile = self._get_profile()
        subs = self._get_subscriptions()
        df = self.get_transactions_df()
        total_balance = float(sum(float(a.get("balance") or 0.0) for a in accounts))
        return {
            "df": df,
            "liquid_cash": total_balance,
            "recurring_bills": subs,
            "fallback_income": float(
                profile.get("monthly_income_estimate") or 0.0
            ),
        }

    def get_forecast_inputs(self) -> dict[str, Any]:
        accounts = self._get_accounts()
        profile = self._get_profile()
        subs = self._get_subscriptions()
        df = self.get_transactions_df()
        total_balance = float(sum(float(a.get("balance") or 0.0) for a in accounts))
        return {
            "df": df,
            "current_balance": total_balance,
            "recurring_bills": subs,
            "salary_day": 1,
            "salary_amount": float(profile.get("monthly_income_estimate") or 0.0),
            "buffer_threshold": float(
                profile.get("liquidity_buffer_target") or 15000.0
            ),
            "horizon": 60,
        }


@router.post("/chat", response_model=ChatResponse)
async def chat_with_advisor(
    payload: ChatRequest,
    user: AuthUser = Depends(verify_supabase_jwt),
    supabase=Depends(get_user_supabase),
) -> ChatResponse:
    """Invoke the tool-grounded Gemini AI Advisor scoped to the caller's JWT."""
    loader = SupabaseUserContextLoader(supabase_client=supabase, user_id=user.user_id)
    history_dicts = [turn.model_dump() for turn in payload.history]

    try:
        # Offload blocking google-genai + CPU ML calls so Uvicorn stays responsive.
        result = await asyncio.to_thread(
            run_grounded_copilot,
            user_message=payload.message,
            history=history_dicts,
            context_loader=loader,
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"ML engine modules are not yet wired: {exc}",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"AI Advisor failed to respond: {exc}",
        ) from exc

    return ChatResponse(
        reply=result["reply"],
        tools_invoked=result["tools_invoked"],
    )
