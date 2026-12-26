"""Live ML FastAPI router wired directly to backend/app/ml/ (Models 1-6).

All CPU-bound ML calls are offloaded with `asyncio.to_thread(...)`, and
user-scoped database reads/writes go through `get_user_supabase` (Postgres RLS).
"""

from __future__ import annotations

import asyncio
from datetime import date
from math import isfinite
from typing import Annotated

import pandas as pd
from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from postgrest.exceptions import APIError
from pydantic import BaseModel, ConfigDict, Field
from supabase import Client

from app.core.auth import AuthUser, verify_supabase_jwt
from app.core.db_errors import raise_database_error
from app.core.supabase_client import get_user_supabase
from app.ml.categorizer import categorize_transaction
from app.ml.drift import detect_category_drift
from app.ml.forecaster import forecast_cashflow_60d, run_what_if_simulation
from app.ml.health_score import compute_health_score, compute_health_score_from_df
from app.ml.recurring import detect_recurring_payments
from app.schemas.contracts import (
    CategorizeRequest,
    CategorizeResponse,
    DriftRequest,
    DriftResponse,
    FeedbackRequest,
    FeedbackResponse,
    ForecastPeriod,
    ForecastRequest,
    ForecastResponse,
    HealthScoreRequest,
    HealthScoreResponse,
    MerchantRuleRow,
    RecurringItem,
    RecurringRequest,
    RecurringResponse,
    WhatIfRequest,
    WhatIfResponse,
)

router = APIRouter(
    prefix="/api/v1/ml",
    tags=["ml"],
    dependencies=[Depends(verify_supabase_jwt)],
)


def _rows_to_ml_df(rows: list[dict]) -> pd.DataFrame:
    """Adapt Supabase transaction rows (Durvesh schema) to ML DataFrame columns."""
    if not rows:
        return pd.DataFrame(
            columns=["txn_type", "merchant_normalized", "category", "amount", "txn_timestamp"]
        )
    adapted: list[dict] = []
    for r in rows:
        raw_amt = r.get("amount")
        try:
            amt = float(raw_amt)
        except (TypeError, ValueError):
            continue
        if not isfinite(amt):
            continue
        raw_type = str(r.get("transaction_type") or r.get("txn_type") or "").strip().lower()
        if raw_type in {"income", "credit", "cr"} or amt > 0 and not raw_type:
            txn_type = "CREDIT"
        else:
            txn_type = "DEBIT"
        merchant = str(
            r.get("merchant_normalized")
            or r.get("merchant_name")
            or r.get("description")
            or "UNKNOWN"
        ).strip().upper()
        adapted.append(
            {
                "txn_type": txn_type,
                "merchant_normalized": merchant,
                "category": str(r.get("category") or "Transfers & Others"),
                "amount": abs(amt),
                "txn_timestamp": r.get("txn_timestamp"),
            }
        )
    return pd.DataFrame(adapted)


def _fetch_user_txns_df(client: Client, user_id: str, limit: int = 1000) -> pd.DataFrame:
    try:
        res = (
            client.table("transactions")
            .select("*")
            .eq("user_id", user_id)
            .order("txn_timestamp", desc=False)
            .limit(limit)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)
    return _rows_to_ml_df(res.data or [])


def _fetch_user_balance(client: Client, user_id: str) -> float:
    try:
        res = (
            client.table("accounts")
            .select("balance")
            .eq("user_id", user_id)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)
    total = 0.0
    for row in res.data or []:
        try:
            v = float(row.get("balance") or 0.0)
        except (TypeError, ValueError):
            continue
        if isfinite(v):
            total += v
    return round(total, 2)


def _fetch_user_rules(client: Client, user_id: str) -> dict[str, str]:
    try:
        res = (
            client.table("merchant_rules")
            .select("merchant_name,category")
            .eq("user_id", user_id)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)
    return {
        str(r["merchant_name"]): str(r["category"])
        for r in (res.data or [])
        if r.get("merchant_name") and r.get("category")
    }


def _fetch_user_profile(client: Client, user_id: str) -> dict:
    try:
        res = (
            client.table("profiles")
            .select("liquidity_buffer_target,monthly_income_estimate")
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
    except APIError:
        return {}
    return res.data[0] if res.data else {}


class FlexibleRecurringRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    transactions: list[dict] = Field(default_factory=list)
    lookback_days: int = Field(default=180, ge=1, le=730)


class FlexibleWhatIfRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    # Rich Model 4 shock payload (used by /simulator)
    extra_monthly_emi: float = 0.0
    extra_emi_day: int = 5
    one_time_expense: float = 0.0
    one_time_day_offset: int = 15
    monthly_income_delta: float = 0.0
    cancelled_subscriptions: list[str] = Field(default_factory=list)
    horizon: int = Field(default=60, ge=7, le=365)
    buffer_threshold: float | None = None
    # Legacy simple payload (backward compatible)
    current_balance: float | None = None
    monthly_income: float | None = None
    monthly_expenses: float | None = None
    spending_change_percent: float | None = None


def _map_cadence_to_contract(cadence: str) -> str:
    return "annual" if cadence == "yearly" else cadence


@router.post("/categorize", response_model=CategorizeResponse)
async def categorize(
    payload: CategorizeRequest,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> CategorizeResponse:
    user_rules = _fetch_user_rules(client, user.user_id)
    amount = float(payload.amount) if payload.amount is not None else 0.0
    txn_type = "CREDIT" if amount > 0 else "DEBIT"
    result = await asyncio.to_thread(
        categorize_transaction,
        merchant_raw=payload.merchant_name or payload.description,
        narration=payload.description,
        amount=abs(amount),
        txn_type=txn_type,
        user_rules=user_rules,
    )
    return CategorizeResponse(
        category=result["category"],
        confidence=float(result["confidence"]),
        rationale=(
            f"Matched via {result['source']} "
            f"(normalized: {result['merchant_normalized']}, "
            f"needs_review={result['needs_review']})."
        ),
    )


@router.post("/feedback", response_model=FeedbackResponse)
def submit_feedback(
    payload: FeedbackRequest,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> FeedbackResponse:
    merchant = payload.merchant_name.strip().lower()
    try:
        rule_result = (
            client.table("merchant_rules")
            .upsert(
                {
                    "user_id": user.user_id,
                    "merchant_name": merchant,
                    "category": payload.category,
                },
                on_conflict="user_id,merchant_name",
            )
            .execute()
        )
        if not rule_result.data:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Supabase did not return the saved merchant rule",
            )
        transactions_result = (
            client.table("transactions")
            .update({"category": payload.category})
            .eq("user_id", user.user_id)
            .ilike("merchant_name", merchant)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)

    return FeedbackResponse(
        rule=MerchantRuleRow.model_validate(rule_result.data[0]),
        updated_transactions=len(transactions_result.data or []),
    )


@router.get("/health-score")
async def health_score_get(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> dict:
    df = _fetch_user_txns_df(client, user.user_id)
    bills = await asyncio.to_thread(detect_recurring_payments, df)
    cash = _fetch_user_balance(client, user.user_id)
    profile = _fetch_user_profile(client, user.user_id)
    fallback_income = float(profile.get("monthly_income_estimate") or 0.0)
    return await asyncio.to_thread(
        compute_health_score_from_df,
        df=df,
        liquid_cash=cash,
        recurring_bills=bills,
        fallback_income=fallback_income,
    )


@router.get("/forecast")
async def forecast_get(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
    horizon: Annotated[int, Query(ge=7, le=365)] = 60,
    buffer: Annotated[float | None, Query(ge=0)] = None,
) -> dict:
    df = _fetch_user_txns_df(client, user.user_id)
    bills = await asyncio.to_thread(detect_recurring_payments, df)
    cash = _fetch_user_balance(client, user.user_id)
    profile = _fetch_user_profile(client, user.user_id)
    buf = (
        float(buffer)
        if buffer is not None
        else float(profile.get("liquidity_buffer_target") or 15000.0)
    )
    fallback_income = float(profile.get("monthly_income_estimate") or 0.0)
    return await asyncio.to_thread(
        forecast_cashflow_60d,
        df=df,
        current_balance=cash,
        recurring_bills=bills,
        salary_amount=fallback_income if fallback_income > 0 else None,
        buffer_threshold=buf,
        horizon=horizon,
    )


@router.get("/drift")
async def drift_get(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> dict:
    df = _fetch_user_txns_df(client, user.user_id)
    return await asyncio.to_thread(detect_category_drift, df)


@router.post("/recurring")
async def recurring(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
    payload: FlexibleRecurringRequest | None = Body(default=None),
) -> dict:
    txns_in = payload.transactions if payload is not None else []
    if txns_in:
        df = pd.DataFrame(
            [
                {
                    "txn_type": str(t.get("txn_type") or "DEBIT").upper(),
                    "merchant_normalized": str(
                        t.get("merchant_normalized") or t.get("merchant_name") or "UNKNOWN"
                    )
                    .strip()
                    .upper(),
                    "category": str(t.get("category") or "Transfers & Others"),
                    "amount": float(t.get("amount") or 0.0),
                    "txn_timestamp": t.get("txn_timestamp"),
                }
                for t in txns_in
            ]
        )
    else:
        df = _fetch_user_txns_df(client, user.user_id)

    detected = await asyncio.to_thread(detect_recurring_payments, df)
    contract_subs = [
        {
            "merchant_name": item["merchant_normalized"],
            "avg_amount": float(item["avg_amount"]),
            "frequency": _map_cadence_to_contract(item["cadence"]),
            "next_expected_at": item["next_due_date"],
            "currency": "INR",
        }
        for item in detected
    ]
    return {"subscriptions": contract_subs, "items": detected}


@router.post("/forecast", response_model=ForecastResponse)
async def forecast(
    payload: ForecastRequest,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> ForecastResponse:
    df = _fetch_user_txns_df(client, user.user_id)
    bills = await asyncio.to_thread(detect_recurring_payments, df)
    current_balance = (
        float(payload.current_balance)
        if payload.current_balance != 0
        else _fetch_user_balance(client, user.user_id)
    )
    horizon_days = max(30, min(int(payload.months) * 30, 365))
    fc = await asyncio.to_thread(
        forecast_cashflow_60d,
        df=df,
        current_balance=current_balance,
        recurring_bills=bills,
        salary_amount=float(payload.monthly_income) if payload.monthly_income > 0 else None,
        horizon=horizon_days,
    )
    # Sample month-end checkpoints from the live daily probabilistic series
    series = fc["series"]
    periods: list[ForecastPeriod] = []
    for m in range(1, payload.months + 1):
        idx = min(len(series) - 1, m * 30 - 1)
        pt = series[idx]
        periods.append(
            ForecastPeriod(
                month=pt["date"][:7],
                projected_balance=float(pt["p50"]),
                expected_income=float(payload.monthly_income),
                expected_expenses=float(payload.monthly_expenses),
            )
        )
    return ForecastResponse(forecast=periods)


@router.post("/what-if")
async def what_if(
    payload: FlexibleWhatIfRequest,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> dict:
    df = _fetch_user_txns_df(client, user.user_id)
    bills = await asyncio.to_thread(detect_recurring_payments, df)
    profile = _fetch_user_profile(client, user.user_id)

    cash = (
        float(payload.current_balance)
        if payload.current_balance is not None
        else _fetch_user_balance(client, user.user_id)
    )
    buf = (
        float(payload.buffer_threshold)
        if payload.buffer_threshold is not None
        else float(profile.get("liquidity_buffer_target") or 15000.0)
    )
    fallback_income = (
        float(payload.monthly_income)
        if payload.monthly_income is not None and payload.monthly_income > 0
        else float(profile.get("monthly_income_estimate") or 0.0)
    )

    if payload.spending_change_percent is not None and payload.monthly_expenses is not None:
        expense_delta = float(payload.monthly_expenses) * (
            float(payload.spending_change_percent) / 100.0
        )
        shocks = {
            "extra_monthly_emi": max(0.0, expense_delta),
            "monthly_income_delta": max(0.0, -expense_delta),
        }
        sim = await asyncio.to_thread(
            run_what_if_simulation,
            df=df,
            current_balance=cash,
            recurring_bills=bills,
            shocks=shocks,
            buffer_threshold=buf,
            horizon=30,
            salary_amount=fallback_income if fallback_income > 0 else None,
        )
        base_end = float(sim["baseline"]["day_60_p50"])
        scen_end = float(sim["simulated"]["day_60_p50"])
        return {
            **sim,
            "current_month_end_balance": round(base_end, 2),
            "scenario_month_end_balance": round(scen_end, 2),
            "difference": round(scen_end - base_end, 2),
            "currency": "INR",
        }

    shocks = {
        "extra_monthly_emi": float(payload.extra_monthly_emi),
        "extra_emi_day": int(payload.extra_emi_day),
        "one_time_expense": float(payload.one_time_expense),
        "one_time_day_offset": int(payload.one_time_day_offset),
        "monthly_income_delta": float(payload.monthly_income_delta),
        "cancelled_subscriptions": list(payload.cancelled_subscriptions),
    }
    return await asyncio.to_thread(
        run_what_if_simulation,
        df=df,
        current_balance=cash,
        recurring_bills=bills,
        shocks=shocks,
        buffer_threshold=buf,
        horizon=int(payload.horizon),
        salary_amount=fallback_income if fallback_income > 0 else None,
    )


@router.post("/drift", response_model=DriftResponse)
async def drift(
    payload: DriftRequest,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> DriftResponse:
    df = _fetch_user_txns_df(client, user.user_id)
    res = await asyncio.to_thread(detect_category_drift, df)
    alerts = res.get("alerts", [])
    if alerts:
        top = alerts[0]
        score = round(float(top["pct_change"]) / 100.0, 4)
        return DriftResponse(
            drift_detected=True,
            drift_score=max(0.0, score),
            summary=(
                f"ADWIN detected +{top['pct_change']}% spending shift in "
                f"{top['category']} on {top['detected_at']}."
            ),
        )
    # Fallback ratio summary when user has < 15 days of history for ADWIN
    if payload.baseline_expense_total > 0:
        score = abs(
            float(payload.recent_expense_total) - float(payload.baseline_expense_total)
        ) / float(payload.baseline_expense_total)
    else:
        score = 0.0
    return DriftResponse(
        drift_detected=False,
        drift_score=round(max(0.0, score), 4),
        summary="No category lifestyle-creep drift detected by River ADWIN.",
    )


@router.post("/health-score", response_model=HealthScoreResponse)
async def health_score(
    payload: HealthScoreRequest,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> HealthScoreResponse:
    if payload.monthly_income > 0 or payload.monthly_expenses > 0:
        result = await asyncio.to_thread(
            compute_health_score,
            monthly_income=float(payload.monthly_income),
            monthly_fixed=float(payload.monthly_expenses) * 0.5,
            monthly_variable=float(payload.monthly_expenses) * 0.5,
            liquid_cash=float(payload.savings_balance),
            monthly_debt_emi=float(payload.debt_balance) * 0.05,
        )
    else:
        df = _fetch_user_txns_df(client, user.user_id)
        bills = await asyncio.to_thread(detect_recurring_payments, df)
        cash = _fetch_user_balance(client, user.user_id)
        result = await asyncio.to_thread(
            compute_health_score_from_df,
            df=df,
            liquid_cash=cash,
            recurring_bills=bills,
        )

    score = int(round(result["overall_score"]))
    band = (
        "excellent"
        if score >= 80
        else "good"
        if score >= 65
        else "fair"
        if score >= 45
        else "needs_attention"
    )
    factors = [
        f"Savings rate: {result['savings_rate_pct']}%",
        f"Emergency runway: {result['emergency_runway_months']} months",
        f"Debt-to-income: {result['dti_pct']}%",
        f"Fixed obligations ratio: {result['fixed_ratio_pct']}%",
    ]
    return HealthScoreResponse(score=score, band=band, factors=factors)
