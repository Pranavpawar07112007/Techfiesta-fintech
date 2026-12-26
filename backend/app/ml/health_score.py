"""Model 6: Deterministic 0-100 Financial Health Score (4-Pillar Formula).

Pillars:
    - 30% Savings Rate (`s_savings`)
    - 30% Emergency Runway (`s_runway`)
    - 25% Debt-to-Income (`s_dti`)
    - 15% Fixed Obligations Ratio (`s_fixed`)

All denominators are guarded against divide-by-zero and non-finite inputs.
Zero NaN/Inf values can ever appear in the returned dict.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    return v if math.isfinite(v) else default


def _clip(value: float, lo: float = 0.0, hi: float = 100.0) -> float:
    if not math.isfinite(value):
        return lo
    return max(lo, min(hi, value))


def _safe_round(value: float, digits: int = 2) -> float:
    if not math.isfinite(value):
        return 0.0
    return round(float(value), digits)


def compute_health_score(
    monthly_income: float,
    monthly_fixed: float,
    monthly_variable: float,
    liquid_cash: float,
    monthly_debt_emi: float,
) -> dict[str, Any]:
    """Compute the deterministic 4-pillar 0-100 Financial Health Score."""
    income = max(0.0, _safe_float(monthly_income, 0.0))
    fixed = max(0.0, _safe_float(monthly_fixed, 0.0))
    variable = max(0.0, _safe_float(monthly_variable, 0.0))
    cash = max(0.0, _safe_float(liquid_cash, 0.0))
    debt_emi = max(0.0, _safe_float(monthly_debt_emi, 0.0))

    total_expenses = fixed + variable
    net_savings = income - total_expenses

    # Ratios with divide-by-zero protection
    if income > 0:
        savings_rate = net_savings / income
        dti = debt_emi / income
        fixed_ratio = fixed / income
    else:
        savings_rate = 0.0 if total_expenses <= 0 else -1.0
        dti = 0.0 if debt_emi <= 0 else 1.0
        fixed_ratio = 0.0 if fixed <= 0 else 1.0

    essential_burn = fixed + 0.5 * variable
    if essential_burn > 0:
        runway_months = cash / essential_burn
    else:
        # Zero burn: full 6+ month cushion if holding cash, else 0
        runway_months = 12.0 if cash > 0 else 0.0

    # 4-pillar sub-scores clamped to [0, 100]
    s_savings = _clip((savings_rate / 0.30) * 100.0, 0.0, 100.0)
    s_runway = _clip((runway_months / 6.0) * 100.0, 0.0, 100.0)
    s_dti = _clip((1.0 - max(0.0, dti - 0.10) / 0.40) * 100.0, 0.0, 100.0)
    s_fixed = _clip((1.0 - max(0.0, fixed_ratio - 0.40) / 0.40) * 100.0, 0.0, 100.0)

    overall_score = _clip(
        0.30 * s_savings + 0.30 * s_runway + 0.25 * s_dti + 0.15 * s_fixed,
        0.0,
        100.0,
    )

    return {
        "overall_score": _safe_round(overall_score, 1),
        "savings_rate_pct": _safe_round(savings_rate * 100.0, 2),
        "fixed_ratio_pct": _safe_round(fixed_ratio * 100.0, 2),
        "emergency_runway_months": _safe_round(runway_months, 2),
        "dti_pct": _safe_round(dti * 100.0, 2),
        "sub_scores": {
            "savings": _safe_round(s_savings, 2),
            "runway": _safe_round(s_runway, 2),
            "dti": _safe_round(s_dti, 2),
            "fixed": _safe_round(s_fixed, 2),
        },
    }


def _normalize_bill_to_monthly(bill: dict[str, Any]) -> float:
    amt = max(0.0, _safe_float(bill.get("avg_amount"), 0.0))
    cadence = str(bill.get("cadence") or bill.get("frequency") or "monthly").strip().lower()
    if cadence == "weekly":
        return amt * 4.33
    if cadence in {"yearly", "annual"}:
        return amt / 12.0
    if cadence == "quarterly":
        return amt / 3.0
    return amt


def compute_health_score_from_df(
    df: pd.DataFrame,
    liquid_cash: float,
    recurring_bills: list[dict[str, Any]],
    fallback_income: float = 0.0,
) -> dict[str, Any]:
    """Derive trailing 90-day monthly averages and compute the health score."""
    bills = recurring_bills or []
    monthly_fixed = 0.0
    monthly_debt_emi = 0.0
    recurring_merchants: set[str] = set()

    for bill in bills:
        m_amt = _normalize_bill_to_monthly(bill)
        monthly_fixed += m_amt
        if bool(bill.get("is_emi")):
            monthly_debt_emi += m_amt
        m_name = str(bill.get("merchant_normalized") or "").strip().upper()
        if m_name:
            recurring_merchants.add(m_name)

    monthly_income = max(0.0, _safe_float(fallback_income, 0.0))
    monthly_variable = 0.0

    if df is not None and not df.empty and {"txn_type", "amount", "txn_timestamp"}.issubset(df.columns):
        work = df.copy()
        work["txn_type"] = work["txn_type"].astype(str).str.strip().str.upper()
        work["amount"] = pd.to_numeric(work["amount"], errors="coerce")
        work["txn_timestamp"] = pd.to_datetime(
            work["txn_timestamp"], errors="coerce", utc=True
        ).dt.tz_convert(None)
        work = work.replace([np.inf, -np.inf], np.nan).dropna(
            subset=["amount", "txn_timestamp"]
        )
        work = work[work["amount"] > 0]

        if not work.empty:
            max_ts = work["txn_timestamp"].max()
            cutoff_ts = max_ts - pd.Timedelta(days=90)
            window = work[work["txn_timestamp"] >= cutoff_ts]
            if not window.empty:
                span_days = int((window["txn_timestamp"].max().normalize() - window["txn_timestamp"].min().normalize()).days) + 1
                months = max(1.0, span_days / 30.0)

                credits = window[window["txn_type"] == "CREDIT"]
                if not credits.empty:
                    inferred_monthly_income = float(credits["amount"].sum()) / months
                    if math.isfinite(inferred_monthly_income) and inferred_monthly_income > 0:
                        monthly_income = inferred_monthly_income

                debits = window[window["txn_type"] == "DEBIT"]
                if recurring_merchants and "merchant_normalized" in debits.columns:
                    norm_col = debits["merchant_normalized"].astype(str).str.strip().str.upper()
                    debits = debits[~norm_col.isin(recurring_merchants)]

                if not debits.empty:
                    monthly_variable = float(debits["amount"].sum()) / months

    return compute_health_score(
        monthly_income=monthly_income,
        monthly_fixed=monthly_fixed,
        monthly_variable=monthly_variable,
        liquid_cash=liquid_cash,
        monthly_debt_emi=monthly_debt_emi,
    )
