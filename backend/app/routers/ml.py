from calendar import monthrange
from datetime import date, timedelta
from math import isfinite
from typing import Annotated, TypeVar

from fastapi import APIRouter, Depends, HTTPException, status
from postgrest.exceptions import APIError
from pydantic import BaseModel
from supabase import Client

from app.core.auth import AuthUser, verify_supabase_jwt
from app.core.db_errors import raise_database_error
from app.core.supabase_client import get_user_supabase
from app.schemas.contracts import (
    CategorizeRequest,
    CategorizeResponse,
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
    DriftRequest,
    DriftResponse,
)


try:
    from app.ml.categorization import categorize_transaction as _categorize
except ImportError:
    _categorize = None

try:
    from app.ml.recurring import detect_recurring_transactions as _recurring
except ImportError:
    _recurring = None

try:
    from app.ml.forecast import forecast_cash_flow as _forecast
except ImportError:
    _forecast = None

try:
    from app.ml.what_if import simulate_scenario as _what_if
except ImportError:
    _what_if = None

try:
    from app.ml.drift import detect_drift as _drift
except ImportError:
    _drift = None

try:
    from app.ml.health_score import calculate_health_score as _health_score
except ImportError:
    _health_score = None


router = APIRouter(
    prefix="/api/v1/ml",
    tags=["ml"],
    dependencies=[Depends(verify_supabase_jwt)],
)


def _month_offset(start: date, offset: int) -> date:
    month_index = start.month - 1 + offset
    year = start.year + month_index // 12
    month = month_index % 12 + 1
    day = min(start.day, monthrange(year, month)[1])
    return date(year, month, day)


ModelT = TypeVar("ModelT", bound=BaseModel)


def _safe_result(data: dict[str, object], model: type[ModelT]) -> ModelT:
    try:
        return model.model_validate(data)
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="ML service returned an invalid response",
        ) from exc


@router.post("/categorize", response_model=CategorizeResponse)
def categorize(payload: CategorizeRequest) -> CategorizeResponse:
    if _categorize is not None:
        return _safe_result(_categorize(**payload.model_dump()), CategorizeResponse)
    description = (payload.merchant_name or payload.description).lower()
    category = "Food & Dining" if any(
        word in description for word in ("swiggy", "zomato", "restaurant", "cafe")
    ) else "Shopping"
    return CategorizeResponse(
        category=category,
        confidence=0.72,
        rationale="Provisional category based on the transaction description.",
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


@router.post("/recurring", response_model=RecurringResponse)
def recurring(payload: RecurringRequest) -> RecurringResponse:
    if _recurring is not None:
        return _safe_result(_recurring(**payload.model_dump()), RecurringResponse)

    grouped: dict[str, list[RecurringItem]] = {}
    for transaction in payload.transactions:
        grouped.setdefault(transaction.merchant_name.strip().lower(), []).append(
            transaction
        )
    detected: list[RecurringItem] = []
    for merchant_name, entries in grouped.items():
        if len(entries) < 2:
            continue
        dates = sorted(entry.txn_timestamp.date() for entry in entries)
        gaps = [(right - left).days for left, right in zip(dates, dates[1:])]
        average_gap = sum(gaps) / len(gaps)
        frequency = (
            "weekly" if average_gap < 10 else
            "monthly" if average_gap < 45 else
            "quarterly" if average_gap < 120 else "annual"
        )
        avg_amount = sum(entry.amount / len(entries) for entry in entries)
        detected.append(
            RecurringItem(
                merchant_name=merchant_name,
                avg_amount=avg_amount,
                frequency=frequency,
                next_expected_at=dates[-1] + timedelta(days=round(average_gap)),
            )
        )
    if not payload.transactions and _recurring is None:
        detected.append(
            RecurringItem(
                merchant_name="Example UPI subscription",
                avg_amount=499.0,
                frequency="monthly",
                next_expected_at=_month_offset(date.today(), 1),
            )
        )
    return RecurringResponse(subscriptions=detected)


@router.post("/forecast", response_model=ForecastResponse)
def forecast(payload: ForecastRequest) -> ForecastResponse:
    if _forecast is not None:
        return _safe_result(_forecast(**payload.model_dump()), ForecastResponse)

    periods: list[ForecastPeriod] = []
    balance = payload.current_balance
    today = date.today()
    for offset in range(1, payload.months + 1):
        balance += payload.monthly_income - payload.monthly_expenses
        if not isfinite(balance):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Forecast values must remain finite",
            )
        month = _month_offset(today.replace(day=1), offset)
        periods.append(
            ForecastPeriod(
                month=month.strftime("%Y-%m"),
                projected_balance=balance,
                expected_income=payload.monthly_income,
                expected_expenses=payload.monthly_expenses,
            )
        )
    return ForecastResponse(forecast=periods)


@router.post("/what-if", response_model=WhatIfResponse)
def what_if(payload: WhatIfRequest) -> WhatIfResponse:
    if _what_if is not None:
        return _safe_result(_what_if(**payload.model_dump()), WhatIfResponse)

    current = payload.current_balance + payload.monthly_income - payload.monthly_expenses
    scenario_expenses = payload.monthly_expenses * (
        1 + payload.spending_change_percent / 100
    )
    scenario = payload.current_balance + payload.monthly_income - scenario_expenses
    difference = scenario - current
    if not isfinite(current) or not isfinite(scenario) or not isfinite(difference):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Scenario values must remain finite",
        )
    return WhatIfResponse(
        current_month_end_balance=current,
        scenario_month_end_balance=scenario,
        difference=difference,
    )


@router.post("/drift", response_model=DriftResponse)
def drift(payload: DriftRequest) -> DriftResponse:
    if _drift is not None:
        return _safe_result(_drift(**payload.model_dump()), DriftResponse)

    if payload.baseline_expense_total == 0:
        score = 0.0 if payload.recent_expense_total == 0 else 1.0
    else:
        score = abs(
            payload.recent_expense_total - payload.baseline_expense_total
        ) / payload.baseline_expense_total
    if not isfinite(score):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Drift score must remain finite",
        )
    return DriftResponse(
        drift_detected=score >= 0.25,
        drift_score=score,
        summary=(
            "Recent spending is meaningfully different from the baseline."
            if score >= 0.25 else "Recent spending is near the baseline."
        ),
    )


@router.post("/health-score", response_model=HealthScoreResponse)
def health_score(payload: HealthScoreRequest) -> HealthScoreResponse:
    if _health_score is not None:
        return _safe_result(_health_score(**payload.model_dump()), HealthScoreResponse)

    income = payload.monthly_income
    expense_ratio = payload.monthly_expenses / income if income else 1.0
    savings_months = (
        payload.savings_balance / payload.monthly_expenses
        if payload.monthly_expenses else 6.0
    )
    debt_ratio = payload.debt_balance / income if income else 1.0
    score = round(
        max(
            0.0,
            min(
                100.0,
                70 - max(0, expense_ratio - 0.5) * 40
                + min(savings_months, 6) * 4
                - min(debt_ratio, 2) * 8,
            ),
        )
    )
    band = (
        "excellent" if score >= 80 else
        "good" if score >= 65 else
        "fair" if score >= 45 else "needs_attention"
    )
    factors = [
        "Monthly expenses are within a manageable range."
        if expense_ratio <= 0.8 else
        "Review monthly spending to improve cash flow.",
        "Savings provide a useful emergency buffer."
        if savings_months >= 3 else
        "Build an emergency buffer for essential expenses.",
    ]
    return HealthScoreResponse(score=score, band=band, factors=factors)
