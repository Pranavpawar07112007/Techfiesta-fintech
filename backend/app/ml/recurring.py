"""Model 2: Statistical Recurring Payment & EMI Detector.

Detects weekly, monthly, and yearly recurring DEBIT obligations (subscriptions,
utility bills, and EMIs) using median inter-arrival day deltas and amount
coefficient of variation (CV).

Pure NumPy/Pandas — zero heavy dependencies, zero NaN/Inf in output.
"""

from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
import pandas as pd

_REQUIRED_COLUMNS = {"txn_type", "merchant_normalized", "amount", "txn_timestamp"}
_CADENCE_TARGETS: tuple[tuple[str, int], ...] = (
    ("weekly", 7),
    ("monthly", 30),
    ("yearly", 365),
)
_DELTA_TOLERANCE_DAYS = 3
_MIN_MATCH_FRACTION = 0.75
_DEFAULT_CV_THRESHOLD = 0.05
_UTILITIES_CV_THRESHOLD = 0.12
_UTILITIES_CATEGORY = "Utilities & Services"

_EMI_RE = re.compile(
    r"\b(EMI|LOAN|NACH|ACH|BAJAJ|FINANCE|HOME\s*LOAN|CAR\s*LOAN)\b",
    re.IGNORECASE,
)


def _safe_round(value: float, digits: int = 2) -> float:
    if not math.isfinite(value):
        return 0.0
    return round(float(value), digits)


def _next_due_after(
    last_ts: pd.Timestamp,
    ref_ts: pd.Timestamp,
    cadence_days: int,
    billing_day: int,
) -> str:
    """Compute the next ISO YYYY-MM-DD due date strictly after ref_ts."""
    anchor = max(last_ts, ref_ts).normalize()

    if cadence_days == 30:
        # Advance month-by-month anchored to billing_day (clamped 1..28)
        candidate = pd.Timestamp(year=last_ts.year, month=last_ts.month, day=billing_day)
        while candidate <= anchor:
            year = candidate.year + (candidate.month // 12)
            month = (candidate.month % 12) + 1
            candidate = pd.Timestamp(year=year, month=month, day=billing_day)
        return candidate.strftime("%Y-%m-%d")

    if cadence_days == 365:
        candidate = pd.Timestamp(year=last_ts.year, month=last_ts.month, day=min(last_ts.day, 28))
        while candidate <= anchor:
            candidate = pd.Timestamp(year=candidate.year + 1, month=candidate.month, day=candidate.day)
        return candidate.strftime("%Y-%m-%d")

    # Weekly cadence
    candidate = last_ts.normalize() + pd.Timedelta(days=cadence_days)
    while candidate <= anchor:
        candidate += pd.Timedelta(days=cadence_days)
    return candidate.strftime("%Y-%m-%d")


def _match_cadence(deltas: np.ndarray) -> tuple[str, int] | None:
    if deltas.size == 0:
        return None
    med_dt = float(np.median(deltas))
    if not math.isfinite(med_dt):
        return None

    for cadence, target_days in _CADENCE_TARGETS:
        if abs(med_dt - target_days) <= _DELTA_TOLERANCE_DAYS:
            within_tol = np.abs(deltas - target_days) <= _DELTA_TOLERANCE_DAYS
            if float(np.mean(within_tol)) >= _MIN_MATCH_FRACTION:
                return cadence, target_days
    return None


def detect_recurring_payments(
    df: pd.DataFrame,
    reference_date: pd.Timestamp | None = None,
) -> list[dict[str, Any]]:
    """Detect recurring DEBIT payments from a user's transaction DataFrame.

    Returns a list of dicts sorted by `avg_amount` descending, with zero NaN/Inf.
    """
    if df is None or df.empty or not _REQUIRED_COLUMNS.issubset(df.columns):
        return []

    work = df.copy()
    work["txn_type"] = work["txn_type"].astype(str).str.strip().str.upper()
    work = work[work["txn_type"] == "DEBIT"]
    if work.empty:
        return []

    work["amount"] = pd.to_numeric(work["amount"], errors="coerce")
    work = work.replace([np.inf, -np.inf], np.nan).dropna(subset=["amount", "merchant_normalized", "txn_timestamp"])
    work = work[work["amount"] > 0]
    if work.empty:
        return []

    work["txn_timestamp"] = pd.to_datetime(work["txn_timestamp"], errors="coerce", utc=True).dt.tz_convert(None)
    work = work.dropna(subset=["txn_timestamp"])
    if work.empty:
        return []

    work["merchant_normalized"] = work["merchant_normalized"].astype(str).str.strip()
    work = work[work["merchant_normalized"].str.len() > 0]
    if work.empty:
        return []

    ref_ts = (
        pd.to_datetime(reference_date, utc=True).tz_convert(None)
        if reference_date is not None and pd.notna(reference_date)
        else None
    )

    has_category = "category" in work.columns
    results: list[dict[str, Any]] = []

    for merchant, grp in work.groupby("merchant_normalized", sort=False):
        if len(grp) < 3:
            continue

        grp = grp.sort_values("txn_timestamp", ascending=True)
        ordinal_dates = grp["txn_timestamp"].dt.normalize().map(pd.Timestamp.toordinal).to_numpy(dtype=np.int64)
        deltas = np.diff(ordinal_dates)
        cadence_match = _match_cadence(deltas)
        if cadence_match is None:
            continue

        cadence, target_days = cadence_match
        amounts = grp["amount"].to_numpy(dtype=np.float64)
        mean_amt = float(np.mean(amounts))
        if not math.isfinite(mean_amt) or mean_amt <= 0:
            continue

        cv = float(np.std(amounts, ddof=0) / mean_amt)
        if not math.isfinite(cv):
            cv = 1.0

        majority_category: str | None = None
        if has_category:
            non_null_cats = grp["category"].dropna().astype(str).str.strip()
            if not non_null_cats.empty:
                majority_category = str(non_null_cats.mode().iloc[0])

        cv_limit = (
            _UTILITIES_CV_THRESHOLD
            if majority_category == _UTILITIES_CATEGORY
            else _DEFAULT_CV_THRESHOLD
        )
        if cv >= cv_limit:
            continue

        billing_day = int(np.clip(round(float(grp["txn_timestamp"].dt.day.median())), 1, 28))
        last_ts = grp["txn_timestamp"].iloc[-1]
        effective_ref = ref_ts if ref_ts is not None else last_ts
        next_due = _next_due_after(last_ts, effective_ref, target_days, billing_day)
        is_emi = bool(_EMI_RE.search(merchant))

        results.append(
            {
                "merchant_normalized": merchant,
                "cadence": cadence,
                "avg_amount": _safe_round(mean_amt, 2),
                "amount_cv": _safe_round(cv, 4),
                "billing_day": billing_day,
                "next_due_date": next_due,
                "occurrences": int(len(grp)),
                "is_emi": is_emi,
                "category": majority_category,
                "status": "active",
                "currency": "INR",
            }
        )

    results.sort(key=lambda item: item["avg_amount"], reverse=True)
    return results
