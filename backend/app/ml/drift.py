"""Model 5: River ADWIN Lifestyle-Creep Drift + 30-Day Rolling Z-Score Anomalies.

Detects:
    1. Gradual/sudden category spending regime shifts using `river.drift.ADWIN`
       (clock=1 mandatory so daily streams check every calendar day).
    2. Single-transaction outliers using a strictly causal (leakage-free) 30-day
       rolling Z-score (z > 2.5 and amount >= ₹500).

Pure CPU, lightweight, zero NaN/Inf in output.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from river.drift import ADWIN

_REQUIRED_COLUMNS = {"txn_type", "amount", "txn_timestamp", "category"}
_EXCLUDED_DRIFT_CATEGORIES = frozenset(
    {"Housing & Rent", "Financial Services", "Income"}
)
_MIN_SPAN_DAYS = 15
_ADWIN_IGNORE_FIRST_DAYS = 20
_MIN_PCT_CHANGE = 20.0
_MIN_TXNS_FOR_ZSCORE = 5
_ZSCORE_THRESHOLD = 2.5
_MIN_ANOMALY_AMOUNT = 500.0
_MAX_ANOMALIES = 10


def _safe_round(value: float, digits: int = 2) -> float:
    if not math.isfinite(value):
        return 0.0
    return round(float(value), digits)


def _detect_adwin_alerts(
    debits: pd.DataFrame,
    full_date_index: pd.DatetimeIndex,
) -> list[dict[str, Any]]:
    """Run ADWIN daily drift detection per non-fixed debit category."""
    alerts: list[dict[str, Any]] = []
    eligible = debits[~debits["category"].isin(_EXCLUDED_DRIFT_CATEGORIES)]
    if eligible.empty or len(full_date_index) <= _ADWIN_IGNORE_FIRST_DAYS:
        return alerts

    for category, grp in eligible.groupby("category", sort=False):
        daily = (
            grp.groupby(grp["txn_timestamp"].dt.normalize())["amount"]
            .sum()
            .reindex(full_date_index, fill_value=0.0)
            .astype(np.float64)
        )
        values = daily.to_numpy(dtype=np.float64)
        if values.size <= _ADWIN_IGNORE_FIRST_DAYS or float(np.sum(values)) <= 0:
            continue

        adwin = ADWIN(
            delta=0.01,
            clock=1,
            min_window_length=5,
            grace_period=10,
        )

        last_drift_idx: int | None = None
        for idx, val in enumerate(values):
            safe_val = float(val) if math.isfinite(val) else 0.0
            adwin.update(safe_val)
            if idx >= _ADWIN_IGNORE_FIRST_DAYS and adwin.drift_detected:
                last_drift_idx = idx

        if last_drift_idx is None or last_drift_idx <= 0 or last_drift_idx >= len(values):
            continue

        pre_slice = values[:last_drift_idx]
        post_slice = values[last_drift_idx:]
        if pre_slice.size == 0 or post_slice.size == 0:
            continue

        pre_mean = float(np.mean(pre_slice))
        post_mean = float(np.mean(post_slice))
        if not (math.isfinite(pre_mean) and math.isfinite(post_mean)) or pre_mean <= 0:
            continue

        pct_change = ((post_mean - pre_mean) / pre_mean) * 100.0
        if not math.isfinite(pct_change) or pct_change < _MIN_PCT_CHANGE:
            continue

        alerts.append(
            {
                "category": str(category),
                "pre_mean_daily": _safe_round(pre_mean, 2),
                "post_mean_daily": _safe_round(post_mean, 2),
                "pct_change": _safe_round(pct_change, 2),
                "detected_at": full_date_index[last_drift_idx].strftime("%Y-%m-%d"),
            }
        )

    alerts.sort(key=lambda item: item["pct_change"], reverse=True)
    return alerts


def _detect_zscore_anomalies(debits: pd.DataFrame) -> list[dict[str, Any]]:
    """Flag single-transaction outliers using prior 30-day rolling mean/std."""
    anomalies: list[dict[str, Any]] = []
    has_merchant = "merchant_normalized" in debits.columns

    for category, grp in debits.groupby("category", sort=False):
        if len(grp) < _MIN_TXNS_FOR_ZSCORE:
            continue

        grp = grp.sort_values("txn_timestamp", ascending=True).reset_index(drop=True)
        timestamps = grp["txn_timestamp"].tolist()
        amounts = grp["amount"].to_numpy(dtype=np.float64)
        merchants = (
            grp["merchant_normalized"].fillna("UNKNOWN").astype(str).tolist()
            if has_merchant
            else ["UNKNOWN"] * len(grp)
        )

        for i in range(len(grp)):
            amt = float(amounts[i])
            if not math.isfinite(amt) or amt < _MIN_ANOMALY_AMOUNT:
                continue

            ts = timestamps[i]
            window_start = ts - pd.Timedelta(days=30)
            # Strictly prior transactions in [ts - 30d, i) to avoid leakage
            prior_vals = [
                float(amounts[j])
                for j in range(i)
                if timestamps[j] >= window_start and math.isfinite(float(amounts[j]))
            ]
            if len(prior_vals) < 3:
                continue

            mean_val = float(np.mean(prior_vals))
            std_val = float(np.std(prior_vals, ddof=0))
            if not (math.isfinite(mean_val) and math.isfinite(std_val)) or std_val <= 0:
                continue

            z_score = (amt - mean_val) / std_val
            if math.isfinite(z_score) and z_score > _ZSCORE_THRESHOLD:
                anomalies.append(
                    {
                        "date": ts.strftime("%Y-%m-%d"),
                        "merchant_normalized": str(merchants[i]).strip() or "UNKNOWN",
                        "category": str(category),
                        "amount": _safe_round(amt, 2),
                        "z_score": _safe_round(z_score, 2),
                    }
                )

    anomalies.sort(key=lambda item: (item["date"], item["z_score"]), reverse=True)
    return anomalies[:_MAX_ANOMALIES]


def detect_category_drift(df: pd.DataFrame) -> dict[str, list[dict[str, Any]]]:
    """Detect category lifestyle-creep drift (ADWIN) and transaction anomalies (Z-score)."""
    if df is None or df.empty or not _REQUIRED_COLUMNS.issubset(df.columns):
        return {"alerts": [], "anomalies": []}

    work = df.copy()
    work["txn_type"] = work["txn_type"].astype(str).str.strip().str.upper()
    work["amount"] = pd.to_numeric(work["amount"], errors="coerce")
    work["txn_timestamp"] = pd.to_datetime(
        work["txn_timestamp"], errors="coerce", utc=True
    ).dt.tz_convert(None)
    work["category"] = work["category"].fillna("").astype(str).str.strip()

    work = work.replace([np.inf, -np.inf], np.nan).dropna(
        subset=["amount", "txn_timestamp"]
    )
    debits = work[
        (work["txn_type"] == "DEBIT")
        & (work["amount"] > 0)
        & (work["category"].str.len() > 0)
    ]
    if debits.empty:
        return {"alerts": [], "anomalies": []}

    min_date = debits["txn_timestamp"].dt.normalize().min()
    max_date = debits["txn_timestamp"].dt.normalize().max()
    span_days = int((max_date - min_date).days) + 1
    if span_days < _MIN_SPAN_DAYS:
        return {"alerts": [], "anomalies": []}

    full_date_index = pd.date_range(start=min_date, end=max_date, freq="D")
    alerts = _detect_adwin_alerts(debits, full_date_index)
    anomalies = _detect_zscore_anomalies(debits)

    return {"alerts": alerts, "anomalies": anomalies}
