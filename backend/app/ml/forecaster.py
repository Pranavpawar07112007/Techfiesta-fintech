"""Models 3 & 4: 60-Day Probabilistic Cash-Flow Forecaster & What-If Simulator.

Model 3 (`forecast_cashflow_60d`):
    - Infers salary day/amount from CREDIT rows if not supplied.
    - Excludes recurring merchants from DEBIT rows to form daily variable spend.
    - Winsorizes extreme one-off spikes at the 95th percentile before fitting.
    - Fits lightweight CPU-only Holt-Winters ExponentialSmoothing (>= 21 days)
      with empirical residual quantiles (q10_r, q90_r) and cold-start fallback.
    - Applies critical sign inversion: worst-case balance (p10) subtracts HIGH
      spend (v50 + q90_r * scale); best-case (p90) subtracts LOW spend.
    - Enforces p10 <= p50 <= p90 defensively every day with zero NaN/Inf.

Model 4 (`run_what_if_simulation`):
    - Deterministic baseline vs. shocked scenario comparison.
"""

from __future__ import annotations

import math
import re
import warnings
from typing import Any

import numpy as np
import pandas as pd

_SALARY_KEYWORDS_RE = re.compile(
    r"\b(?:SALARY|SAL|PAYROLL|STIPEND|WAGES|INCOME)\b",
    re.IGNORECASE,
)


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    return v if math.isfinite(v) else default


def _safe_round(value: float, digits: int = 2) -> float:
    if not math.isfinite(value):
        return 0.0
    return round(float(value), digits)


def _clean_df(df: pd.DataFrame | None) -> pd.DataFrame:
    if df is None or df.empty:
        return pd.DataFrame()
    required = {"txn_type", "amount", "txn_timestamp"}
    if not required.issubset(df.columns):
        return pd.DataFrame()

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
    return work


def _infer_salary(
    df: pd.DataFrame,
    fallback_income: float = 0.0,
) -> tuple[int, float]:
    """Infer monthly salary day (1..28) and amount from CREDIT rows."""
    fallback_amt = max(0.0, _safe_float(fallback_income, 0.0))
    work = _clean_df(df)
    if work.empty:
        return 1, _safe_round(fallback_amt, 2)

    credits = work[work["txn_type"] == "CREDIT"]
    if credits.empty:
        return 1, _safe_round(fallback_amt, 2)

    # Prioritize category == "Income" or salary keywords in merchant/narration
    priority_mask = pd.Series(False, index=credits.index)
    if "category" in credits.columns:
        priority_mask |= credits["category"].astype(str).str.strip().str.lower() == "income"
    for col in ("merchant_normalized", "merchant_raw", "narration_scrubbed"):
        if col in credits.columns:
            priority_mask |= credits[col].astype(str).str.contains(_SALARY_KEYWORDS_RE, na=False)

    salary_rows = credits[priority_mask] if priority_mask.any() else credits
    if salary_rows.empty:
        return 1, _safe_round(fallback_amt, 2)

    salary_day = int(np.clip(round(float(salary_rows["txn_timestamp"].dt.day.median())), 1, 28))
    monthly_totals = salary_rows.groupby(
        salary_rows["txn_timestamp"].dt.to_period("M")
    )["amount"].sum()
    salary_amount = float(monthly_totals.median()) if not monthly_totals.empty else fallback_amt
    if not math.isfinite(salary_amount) or salary_amount <= 0:
        salary_amount = fallback_amt

    return salary_day, _safe_round(salary_amount, 2)


def _daily_variable_spend(
    work: pd.DataFrame,
    recurring_bills: list[dict[str, Any]],
) -> pd.Series:
    """Build a contiguous daily variable DEBIT spend series (fill_value=0.0)."""
    if work.empty:
        return pd.Series(dtype=np.float64)

    debits = work[work["txn_type"] == "DEBIT"].copy()
    if debits.empty:
        return pd.Series(dtype=np.float64)

    recurring_merchants = {
        str(b.get("merchant_normalized", "")).strip().upper()
        for b in (recurring_bills or [])
        if b.get("merchant_normalized")
    }
    if recurring_merchants and "merchant_normalized" in debits.columns:
        norm_col = debits["merchant_normalized"].astype(str).str.strip().str.upper()
        debits = debits[~norm_col.isin(recurring_merchants)]

    if debits.empty:
        return pd.Series(dtype=np.float64)

    daily = debits.groupby(debits["txn_timestamp"].dt.normalize())["amount"].sum()
    idx = pd.date_range(start=daily.index.min(), end=daily.index.max(), freq="D")
    daily = daily.reindex(idx, fill_value=0.0).astype(np.float64)

    # Winsorize extreme one-off spikes at 95th percentile before fitting
    if len(daily) >= 10:
        cap = float(np.percentile(daily.to_numpy(dtype=np.float64), 95))
        if math.isfinite(cap) and cap > 0:
            daily = daily.clip(upper=cap)

    return daily


def _fit_spend_model(
    daily_var: pd.Series,
    horizon: int,
) -> tuple[np.ndarray, float, float]:
    """Fit Holt-Winters daily spend model (>= 21 days) or cold-start fallback."""
    if daily_var.empty:
        p50 = np.full(horizon, 500.0, dtype=np.float64)
        std_d = 150.0
        return p50, -1.28 * std_d, 1.28 * std_d

    values = daily_var.to_numpy(dtype=np.float64)
    mean_d = float(np.mean(values)) if values.size > 0 else 500.0
    std_d = float(np.std(values, ddof=0)) if values.size > 1 else max(mean_d * 0.3, 50.0)
    if not math.isfinite(mean_d):
        mean_d = 500.0
    if not math.isfinite(std_d):
        std_d = max(mean_d * 0.3, 50.0)

    if len(daily_var) >= 21 and float(np.sum(values)) > 0:
        try:
            from statsmodels.tsa.holtwinters import ExponentialSmoothing

            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                hw = ExponentialSmoothing(
                    daily_var,
                    trend="add",
                    seasonal="add",
                    seasonal_periods=7,
                    initialization_method="estimated",
                ).fit(optimized=True)

            forecast_vals = np.asarray(hw.forecast(horizon), dtype=np.float64)
            fitted_vals = np.asarray(hw.fittedvalues, dtype=np.float64)
            if np.all(np.isfinite(forecast_vals)) and np.all(np.isfinite(fitted_vals)):
                p50_spend = np.maximum(0.0, forecast_vals)
                residuals = values - fitted_vals
                q10_r, q90_r = np.percentile(residuals, [10, 90])
                q10_f = _safe_float(q10_r, -1.28 * std_d)
                q90_f = _safe_float(q90_r, 1.28 * std_d)
                return p50_spend, min(q10_f, q90_f), max(q10_f, q90_f)
        except Exception:
            pass

    # Cold-start fallback (< 21 days or optimization failure)
    p50_spend = np.full(horizon, max(0.0, mean_d), dtype=np.float64)
    return p50_spend, -1.28 * std_d, 1.28 * std_d


def forecast_cashflow_60d(
    df: pd.DataFrame,
    current_balance: float,
    recurring_bills: list[dict[str, Any]],
    salary_day: int | None = None,
    salary_amount: float | None = None,
    buffer_threshold: float = 15000.0,
    horizon: int = 60,
    shocks: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Produce a 60-day probabilistic cash-flow forecast (p10/p50/p90 bands)."""
    horizon_days = max(1, min(int(horizon), 365))
    start_bal = _safe_float(current_balance, 0.0)
    buffer_val = max(0.0, _safe_float(buffer_threshold, 15000.0))
    shocks_dict = shocks or {}

    work = _clean_df(df)
    inferred_day, inferred_amt = _infer_salary(
        work,
        fallback_income=_safe_float(salary_amount, 0.0) if salary_amount is not None else 0.0,
    )
    eff_salary_day = (
        int(np.clip(int(salary_day), 1, 28))
        if salary_day is not None
        else inferred_day
    )
    eff_salary_amount = (
        max(0.0, _safe_float(salary_amount, inferred_amt))
        if salary_amount is not None
        else inferred_amt
    )

    # Parse what-if shock parameters safely
    monthly_income_delta = _safe_float(shocks_dict.get("monthly_income_delta"), 0.0)
    extra_monthly_emi = max(0.0, _safe_float(shocks_dict.get("extra_monthly_emi"), 0.0))
    extra_emi_day = int(np.clip(int(_safe_float(shocks_dict.get("extra_emi_day"), 5)), 1, 28))
    one_time_expense = max(0.0, _safe_float(shocks_dict.get("one_time_expense"), 0.0))
    one_time_day_offset = int(_safe_float(shocks_dict.get("one_time_day_offset"), 15))
    cancelled_subs = {
        str(m).strip().upper()
        for m in (shocks_dict.get("cancelled_subscriptions") or [])
        if m
    }

    # Build daily variable spend forecast & residual quantiles
    daily_var = _daily_variable_spend(work, recurring_bills or [])
    p50_spend, q10_r, q90_r = _fit_spend_model(daily_var, horizon_days)

    # Anchor forecast start date
    if not work.empty:
        start_date = work["txn_timestamp"].max().normalize()
    else:
        start_date = pd.Timestamp.today().normalize()

    # Pre-index active recurring bills by billing_day (1..28)
    bills_by_day: dict[int, float] = {}
    for bill in (recurring_bills or []):
        m_name = str(bill.get("merchant_normalized", "")).strip().upper()
        if m_name and m_name in cancelled_subs:
            continue
        b_amt = max(0.0, _safe_float(bill.get("avg_amount"), 0.0))
        b_day = int(np.clip(int(_safe_float(bill.get("billing_day"), 1)), 1, 28))
        bills_by_day[b_day] = bills_by_day.get(b_day, 0.0) + b_amt

    bal_p10 = start_bal
    bal_p50 = start_bal
    bal_p90 = start_bal
    breach_date_p50: str | None = None
    breach_date_p10: str | None = None
    series: list[dict[str, Any]] = []

    for d in range(1, horizon_days + 1):
        curr_date = start_date + pd.Timedelta(days=d)
        date_str = curr_date.strftime("%Y-%m-%d")
        day_of_month = curr_date.day

        # Deterministic cash inflows / outflows
        inflow = max(0.0, eff_salary_amount + monthly_income_delta) if day_of_month == eff_salary_day else 0.0
        fixed_outflow = bills_by_day.get(day_of_month, 0.0)
        if extra_monthly_emi > 0 and day_of_month == extra_emi_day:
            fixed_outflow += extra_monthly_emi
        if one_time_expense > 0 and d == one_time_day_offset:
            fixed_outflow += one_time_expense

        # Variable spend with expanding uncertainty horizon
        v50 = max(0.0, _safe_float(p50_spend[d - 1], 0.0))
        scale = math.sqrt(1.0 + 0.015 * d)
        # CRITICAL SIGN INVERSION:
        # worst-case balance (p10) subtracts HIGH spend (q90_r)
        # best-case balance  (p90) subtracts LOW spend  (q10_r)
        v_high = max(0.0, v50 + q90_r * scale)
        v_low = max(0.0, v50 + q10_r * scale)

        bal_p10 += inflow - fixed_outflow - v_high
        bal_p50 += inflow - fixed_outflow - v50
        bal_p90 += inflow - fixed_outflow - v_low

        # Defensive ordering invariant: p10 <= p50 <= p90
        lo = min(bal_p10, bal_p50, bal_p90)
        hi = max(bal_p10, bal_p50, bal_p90)
        mid = min(max(bal_p50, lo), hi)

        p10_r = _safe_round(lo, 2)
        p50_r = _safe_round(mid, 2)
        p90_r = _safe_round(hi, 2)

        if breach_date_p50 is None and p50_r < buffer_val:
            breach_date_p50 = date_str
        if breach_date_p10 is None and p10_r < buffer_val:
            breach_date_p10 = date_str

        series.append(
            {
                "date": date_str,
                "p10": p10_r,
                "p50": p50_r,
                "p90": p90_r,
                "band": [p10_r, p90_r],
            }
        )

    history_days = int(len(daily_var))
    confidence_level = (
        "high"
        if history_days >= 60
        else "medium"
        if history_days >= 21
        else "low_cold_start"
    )
    last = series[-1]
    return {
        "horizon_days": horizon_days,
        "history_days": history_days,
        "confidence_level": confidence_level,
        "buffer_threshold": _safe_round(buffer_val, 2),
        "breach_date_p50": breach_date_p50,
        "breach_date_p10": breach_date_p10,
        "day_60_p10": last["p10"],
        "day_60_p50": last["p50"],
        "day_60_p90": last["p90"],
        "series": series,
    }


def run_what_if_simulation(
    df: pd.DataFrame,
    current_balance: float,
    recurring_bills: list[dict[str, Any]],
    shocks: dict[str, Any] | None,
    buffer_threshold: float = 15000.0,
    horizon: int = 60,
    salary_day: int | None = None,
    salary_amount: float | None = None,
) -> dict[str, Any]:
    """Compare baseline vs. shocked 60-day cash-flow projections."""
    baseline = forecast_cashflow_60d(
        df=df,
        current_balance=current_balance,
        recurring_bills=recurring_bills,
        salary_day=salary_day,
        salary_amount=salary_amount,
        buffer_threshold=buffer_threshold,
        horizon=horizon,
        shocks=None,
    )
    simulated = forecast_cashflow_60d(
        df=df,
        current_balance=current_balance,
        recurring_bills=recurring_bills,
        salary_day=salary_day,
        salary_amount=salary_amount,
        buffer_threshold=buffer_threshold,
        horizon=horizon,
        shocks=shocks,
    )
    net_delta = _safe_round(simulated["day_60_p50"] - baseline["day_60_p50"], 2)
    breach_triggered = bool(
        simulated["breach_date_p50"] or simulated["breach_date_p10"]
    )
    return {
        "baseline": baseline,
        "simulated": simulated,
        "net_day_60_delta": net_delta,
        "breach_triggered": breach_triggered,
    }
