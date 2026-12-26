"""Pytest suite verifying all 6 FinSaathi ML models (backend/app/ml/)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.ml.categorizer import categorize_transaction  # noqa: E402
from app.ml.drift import detect_category_drift  # noqa: E402
from app.ml.forecaster import forecast_cashflow_60d, run_what_if_simulation  # noqa: E402
from app.ml.health_score import compute_health_score  # noqa: E402
from app.ml.recurring import detect_recurring_payments  # noqa: E402
from app.ml.text_utils import build_model_input  # noqa: E402


def _build_180d_indian_df() -> pd.DataFrame:
    """Deterministic 180-day INR/UPI ledger with 7 monthly commitments + Day-120 Food +65% drift."""
    rng = np.random.default_rng(42)
    start = pd.Timestamp("2026-06-01")
    rows: list[dict] = []

    monthly_bills = [
        ("NOBROKER RENT", "Housing & Rent", 18000.0, 1),
        ("HDFC HOMELN EMI", "Financial Services", 15200.0, 5),
        ("BESCOM ELEC BILL", "Utilities & Services", 1600.0, 10),
        ("AIRTEL FIBER", "Utilities & Services", 999.0, 12),
        ("NETFLIX INDIA", "Entertainment & Recreation", 649.0, 15),
        ("SPOTIFY INDIA", "Entertainment & Recreation", 119.0, 18),
        ("LIC OF INDIA", "Financial Services", 2500.0, 22),
    ]

    for d in range(180):
        ts = start + pd.Timedelta(days=d)
        # Monthly salary on the 1st
        if ts.day == 1:
            rows.append(
                {
                    "txn_type": "CREDIT",
                    "merchant_normalized": "CAPGEMINI SAL",
                    "category": "Income",
                    "amount": 85000.0,
                    "txn_timestamp": ts,
                }
            )
        # 7 monthly recurring commitments
        for merchant, cat, amt, bill_day in monthly_bills:
            if ts.day == bill_day:
                # Tiny utility variance (~3%) for BESCOM, exact for others
                actual = round(amt * (1.0 + float(rng.uniform(-0.03, 0.03))), 2) if "BESCOM" in merchant else amt
                rows.append(
                    {
                        "txn_type": "DEBIT",
                        "merchant_normalized": merchant,
                        "category": cat,
                        "amount": actual,
                        "txn_timestamp": ts,
                    }
                )
        # Daily variable Food & Dining with +65% lifestyle creep starting Day 120
        base_food = 300.0 if d < 120 else 495.0
        food_amt = max(80.0, round(float(rng.normal(base_food, 35.0)), 2))
        rows.append(
            {
                "txn_type": "DEBIT",
                "merchant_normalized": "SWIGGY INSTA",
                "category": "Food & Dining",
                "amount": food_amt,
                "txn_timestamp": ts,
            }
        )
        # Regular shopping every 4 days
        if d % 4 == 0:
            rows.append(
                {
                    "txn_type": "DEBIT",
                    "merchant_normalized": "AMAZON RETAIL",
                    "category": "Shopping & Retail",
                    "amount": round(float(rng.uniform(350.0, 950.0)), 2),
                    "txn_timestamp": ts,
                }
            )

    return pd.DataFrame(rows)


def test_model_1_categorizer_tiers():
    # Tier 1: user_rules override takes highest priority
    r_user = categorize_transaction(
        merchant_raw="UPI/DR/1234/CHAI CORNER",
        narration="UPI/DR/1234/CHAI CORNER",
        amount=40.0,
        txn_type="DEBIT",
        user_rules={"CHAI CORNER": "Food & Dining"},
    )
    assert r_user["source"] == "rule"
    assert r_user["confidence"] == 1.0
    assert r_user["category"] == "Food & Dining"
    assert r_user["needs_review"] is False

    # Tier 1 + Tier 2 checks on 25-char truncated Indian UPI strings
    cases = [
        ("UPI/DR/9912/SWIGGY INSTA", 450.0, "DEBIT", "Food & Dining"),
        ("ACH/HDFC HOMELN EMI", 28500.0, "DEBIT", "Financial Services"),
        ("BESCOM ELEC BILL BLR", 1850.0, "DEBIT", "Utilities & Services"),
        ("NEFT CR CAPGEMINI SAL", 85000.0, "CREDIT", "Income"),
    ]
    for raw, amt, ttype, expected_cat in cases:
        res = categorize_transaction(raw, raw, amt, ttype)
        assert res["category"] == expected_cat, f"{raw} -> {res}"
        assert 0.0 <= res["confidence"] <= 1.0
        assert res["source"] in {"rule", "tfidf"}
        assert isinstance(res["needs_review"], bool)

    # Direct Tier 2 ML pipeline sanity via lazy-loaded artifact
    from app.ml.categorizer import _get_model

    model = _get_model()
    for raw, amt, ttype, expected_cat in cases:
        feats = build_model_input(raw, amount=amt, txn_type=ttype)
        probs = model.predict_proba([feats])[0]
        assert np.all((probs >= 0.0) & (probs <= 1.0))
        assert abs(float(np.sum(probs)) - 1.0) < 1e-4


def test_model_2_recurring_detects_all_7():
    df = _build_180d_indian_df()
    detected = detect_recurring_payments(df, reference_date=pd.Timestamp("2026-11-30"))
    merchants = {item["merchant_normalized"] for item in detected}
    expected = {
        "NOBROKER RENT",
        "HDFC HOMELN EMI",
        "BESCOM ELEC BILL",
        "AIRTEL FIBER",
        "NETFLIX INDIA",
        "SPOTIFY INDIA",
        "LIC OF INDIA",
    }
    assert expected.issubset(merchants), f"Missing: {expected - merchants}; got: {merchants}"
    assert len(expected & merchants) == 7
    # Ensure zero NaN/Inf in JSON serialization
    json.dumps(detected, allow_nan=False)


def test_model_3_forecaster_bounds_and_cold_start():
    df = _build_180d_indian_df()
    bills = detect_recurring_payments(df, reference_date=pd.Timestamp("2026-11-30"))
    fc = forecast_cashflow_60d(
        df=df,
        current_balance=65000.0,
        recurring_bills=bills,
        buffer_threshold=15000.0,
        horizon=60,
    )
    assert fc["horizon_days"] == 60
    assert len(fc["series"]) == 60
    for pt in fc["series"]:
        assert pt["p10"] <= pt["p50"] <= pt["p90"]
    json.dumps(fc, allow_nan=False)

    # 0-row empty cold-start
    fc_empty = forecast_cashflow_60d(pd.DataFrame(), current_balance=30000.0, recurring_bills=[])
    assert len(fc_empty["series"]) == 60
    assert all(pt["p10"] <= pt["p50"] <= pt["p90"] for pt in fc_empty["series"])
    json.dumps(fc_empty, allow_nan=False)

    # 5-day short cold-start
    short_df = df[df["txn_timestamp"] < pd.Timestamp("2026-06-06")].copy()
    fc_short = forecast_cashflow_60d(short_df, current_balance=30000.0, recurring_bills=[])
    assert len(fc_short["series"]) == 60
    assert all(pt["p10"] <= pt["p50"] <= pt["p90"] for pt in fc_short["series"])
    json.dumps(fc_short, allow_nan=False)


def test_model_4_what_if_delta():
    df = _build_180d_indian_df()
    bills = detect_recurring_payments(df, reference_date=pd.Timestamp("2026-11-30"))
    sim = run_what_if_simulation(
        df=df,
        current_balance=90000.0,
        recurring_bills=bills,
        shocks={
            "extra_monthly_emi": 25000.0,
            "extra_emi_day": 5,
            "one_time_expense": 60000.0,
            "one_time_day_offset": 15,
        },
        buffer_threshold=15000.0,
        horizon=60,
    )
    json.dumps(sim, allow_nan=False)
    assert abs(sim["net_day_60_delta"] + 110000.0) < 5000.0, sim["net_day_60_delta"]


def test_model_5_drift_adwin_food_dining():
    df = _build_180d_indian_df()
    res = detect_category_drift(df)
    json.dumps(res, allow_nan=False)
    food_alerts = [a for a in res["alerts"] if a["category"] == "Food & Dining"]
    assert food_alerts, f"Expected Food & Dining drift alert; got: {res['alerts']}"
    assert food_alerts[0]["pct_change"] > 30.0, food_alerts[0]


def test_model_6_health_score_exact():
    healthy = compute_health_score(85000, 32000, 22000, 180000, 15200)
    stressed = compute_health_score(85000, 52000, 28000, 35000, 35000)
    json.dumps(healthy, allow_nan=False)
    json.dumps(stressed, allow_nan=False)
    assert healthy["overall_score"] == pytest.approx(86.0, abs=0.1)
    assert stressed["overall_score"] == pytest.approx(21.1, abs=0.1)


def test_subcategorizer_pii_cache_reuse_and_fallback(monkeypatch):
    from unittest.mock import MagicMock

    import app.ml.subcategorizer as submod

    # Reset cache so test is deterministic
    submod._SUBCAT_CACHE.clear()
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-offline")
    monkeypatch.setenv("ENABLE_AI_SUBCATEGORY", "true")

    captured_prompts: list[str] = []

    def fake_generate_content(*, model, contents, config):
        captured_prompts.append(contents)
        parsed = submod.SubcatBatchResponse(
            items=[
                submod.SubcatItem(key="k0", subcategory="cafes & coffee", confidence=0.94),
                submod.SubcatItem(key="k1", subcategory="turf & sports booking", confidence=0.89),
            ]
        )
        resp = MagicMock()
        resp.parsed = parsed
        resp.text = None
        return resp

    fake_client = MagicMock()
    fake_client.models.generate_content.side_effect = fake_generate_content
    monkeypatch.setattr(submod, "_build_client", lambda: fake_client)

    # Include raw PII fields on input dict to verify they are NEVER forwarded to Gemini
    items = [
        {
            "parent_category": "Food & Dining",
            "merchant_normalized": "THIRD WAVE COFFEE",
            "amount": 380.0,
            "txn_type": "DEBIT",
            "narration": "UPI/DR/439012345678/9876543210/user@okicici",
            "account_number": "1234567890123456",
        },
        {
            "parent_category": "Entertainment & Recreation",
            "merchant_normalized": "PLAYO TURF PUNE",
            "amount": 1200.0,
            "txn_type": "DEBIT",
            "utr": "439012345678",
        },
        # Local zero-LLM fast paths
        {
            "parent_category": "Transfers & Others",
            "merchant_normalized": "P2P_TRANSFER ROHIT",
            "amount": 500.0,
            "txn_type": "DEBIT",
        },
        {
            "parent_category": "Transfers & Others",
            "merchant_normalized": "ATM CASH WDL",
            "amount": 2000.0,
            "txn_type": "DEBIT",
        },
        {
            "parent_category": "Income",
            "merchant_normalized": "CAPGEMINI SALARY",
            "amount": 85000.0,
            "txn_type": "CREDIT",
        },
    ]
    existing = {"Food & Dining": ["Cafes & Coffee", "Food Delivery"]}

    first = submod.infer_subcategories_batch(items, existing_by_parent=existing)
    assert len(captured_prompts) == 1
    assert first[0]["subcategory"] == "Cafes & Coffee"
    assert first[0]["subcategory_source"] == "gemini"
    assert first[1]["subcategory"] == "Turf & Sports Booking"
    assert first[2] == {"subcategory": "Peer-to-Peer UPI", "subcategory_confidence": 1.0, "subcategory_source": "rule"}
    assert first[3] == {"subcategory": "ATM Cash Withdrawal", "subcategory_confidence": 1.0, "subcategory_source": "rule"}
    assert first[4] == {"subcategory": "Salary & Payroll", "subcategory_confidence": 1.0, "subcategory_source": "rule"}

    # Verify zero raw PII leaked into prompt payload & existing_subcategories included
    prompt_text = captured_prompts[0]
    assert "9876543210" not in prompt_text
    assert "@okicici" not in prompt_text
    assert "439012345678" not in prompt_text
    assert "1234567890123456" not in prompt_text
    assert "380.0" not in prompt_text
    assert "Cafes & Coffee" in prompt_text
    assert "Food Delivery" in prompt_text

    # Second call on repeated merchants must hit cache (still only 1 Gemini call total!)
    second = submod.infer_subcategories_batch(items[:2], existing_by_parent=existing)
    assert len(captured_prompts) == 1
    assert second[0]["subcategory_source"] == "cache"
    assert second[1]["subcategory_source"] == "cache"

    # Graceful fallback on missing GEMINI_API_KEY
    submod._SUBCAT_CACHE.clear()
    monkeypatch.setenv("GEMINI_API_KEY", "")
    fb_missing = submod.infer_subcategories_batch(items[:1])
    assert fb_missing[0]["subcategory"] == "General"
    assert fb_missing[0]["subcategory_confidence"] == 0.0
    assert fb_missing[0]["subcategory_source"] == "fallback"

    # Graceful fallback on Gemini API exception
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-offline")
    fake_client.models.generate_content.side_effect = RuntimeError("timeout")
    fb_err = submod.infer_subcategories_batch(items[:1])
    assert fb_err[0]["subcategory"] == "General"
    assert fb_err[0]["subcategory_source"] == "fallback"


def test_categorize_transactions_batch_single_llm_pass(monkeypatch):
    from unittest.mock import MagicMock

    import app.ml.subcategorizer as submod
    from app.ml.categorizer import categorize_transactions_batch

    submod._SUBCAT_CACHE.clear()
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-offline")
    monkeypatch.setenv("ENABLE_AI_SUBCATEGORY", "true")

    call_count = 0

    def fake_generate(*, model, contents, config):
        nonlocal call_count
        call_count += 1
        data = json.loads(contents)
        resp = MagicMock()
        resp.parsed = submod.SubcatBatchResponse(
            items=[
                submod.SubcatItem(key=it["key"], subcategory="Quick Commerce", confidence=0.92)
                for it in data["items"]
            ]
        )
        resp.text = None
        return resp

    fake_client = MagicMock()
    fake_client.models.generate_content.side_effect = fake_generate
    monkeypatch.setattr(submod, "_build_client", lambda: fake_client)

    rows = [
        {"merchant_raw": "SWIGGY INSTAMART", "narration": "SWIGGY INSTAMART", "amount": 420.0, "txn_type": "DEBIT"},
        {"merchant_raw": "SWIGGY INSTAMART", "narration": "SWIGGY INSTAMART", "amount": 510.0, "txn_type": "DEBIT"},
        {"merchant_raw": "ZEPTO NOW", "narration": "ZEPTO NOW", "amount": 350.0, "txn_type": "DEBIT"},
    ]
    out = categorize_transactions_batch(rows, include_subcategory=True)
    assert len(out) == 3
    assert call_count == 1
    assert all(r["subcategory"] == "Quick Commerce" for r in out)
    assert all("category" in r for r in out)
