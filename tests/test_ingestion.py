"""Unit tests for FinSaathi multi-channel Indian ingestion, PII scrubbing & PDF math proof."""

from __future__ import annotations

from pathlib import Path
import sys
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
import pandas as pd
import pytest

_BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from app.ingestion.parser import make_dedupe_hash, parse_indian_alert, scrub_pii
from app.ingestion.pdf_parser import parse_bank_statement_pdf, reconcile_statement_rows
from app.ingestion.rebit_aa import generate_salaried_india_seed, validate_rebit_transaction


REALISTIC_INDIAN_ALERTS: list[dict[str, object]] = [
    {
        "name": "HDFC UPI Debit",
        "text": "Rs.450.00 debited from A/c XX1234 via UPI to VPA swiggy@icici Ref 635912345678. Avl Bal Rs.1,42,550.00",
        "amount": 450.00,
        "balance": 142550.00,
        "txn_type": "DEBIT",
        "mode": "UPI",
        "must_not_contain": ["XX1234", "@icici", "635912345678"],
        "must_contain": ["[MASKED_ACC]", "[MASKED_VPA]", "[MASKED_REF]"],
    },
    {
        "name": "SBI UPI Debit with Phone",
        "text": "INR 1,250.50 debited from Acct XX9876 on 26-Dec-26 to zomato.pay@ybl. UPI Ref No: 436198765432. Call 9876543210 if not you.",
        "amount": 1250.50,
        "balance": None,
        "txn_type": "DEBIT",
        "mode": "UPI",
        "must_not_contain": ["XX9876", "@ybl", "436198765432", "9876543210"],
        "must_contain": ["[MASKED_ACC]", "[MASKED_VPA]", "[MASKED_REF]", "[MASKED_PHONE]"],
    },
    {
        "name": "HDFC NEFT Salary Credit",
        "text": "Dear Customer, A/c No. 50100234567890 credited with Rs.85,000.00 on 01/12/2026 via NEFT INFOSYS LTD SALARY UTR HDFC000123456789. Bal: INR 2,10,000.00",
        "amount": 85000.00,
        "balance": 210000.00,
        "txn_type": "CREDIT",
        "mode": "NEFT",
        "must_not_contain": ["50100234567890", "HDFC000123456789"],
        "must_contain": ["[MASKED_ACC]", "[MASKED_REF]"],
    },
    {
        "name": "ICICI Credit Card Spend",
        "text": "Your ICICI Bank Card XX4321 used for Rs.2,499.00 at AMAZON INDIA on 15-12-2026. Avl Lmt Rs.97,501.00. SMS BLOCK to 9215676766.",
        "amount": 2499.00,
        "balance": 97501.00,
        "txn_type": "DEBIT",
        "mode": "CARD",
        "must_not_contain": ["XX4321", "9215676766"],
        "must_contain": ["[MASKED_ACC]", "[MASKED_PHONE]"],
    },
    {
        "name": "HDFC ACH Loan EMI",
        "text": "ACH D- HDFC HOME LOAN EMI-15200.00 debited from A/c ...1234 for Rs.15,200.00 on 05-12-2026 Ref 998877665544.",
        "amount": 15200.00,
        "balance": None,
        "txn_type": "DEBIT",
        "mode": "ACH",
        "must_not_contain": ["...1234", "998877665544"],
        "must_contain": ["[MASKED_ACC]", "[MASKED_REF]"],
    },
    {
        "name": "Axis Bank Full Card Number & +91 Phone",
        "text": "Alert: Rs 649 debited from Axis Bank A/c no. XX7788 on 10-12-2026 towards NETFLIX.COM via Card 4532123456789012. Call +91-9820012345.",
        "amount": 649.00,
        "balance": None,
        "txn_type": "DEBIT",
        "mode": "CARD",
        "must_not_contain": ["XX7788", "4532123456789012", "9820012345"],
        "must_contain": ["[MASKED_ACC]", "[MASKED_PHONE]"],
    },
]


@pytest.mark.parametrize("case", REALISTIC_INDIAN_ALERTS, ids=lambda c: str(c["name"]))
def test_scrub_pii_and_parse_indian_alerts(case: dict[str, object]) -> None:
    raw = str(case["text"])
    parsed = parse_indian_alert(raw)
    scrubbed = str(parsed["narration_scrubbed"])

    # Assert zero raw PII survives
    for forbidden in case["must_not_contain"]:  # type: ignore[union-attr]
        assert forbidden not in scrubbed, f"Raw PII '{forbidden}' leaked in: {scrubbed}"
        assert forbidden not in str(parsed["merchant_raw"]), f"Raw PII '{forbidden}' leaked in merchant_raw"

    for marker in case["must_contain"]:  # type: ignore[union-attr]
        assert marker in scrubbed, f"Expected '{marker}' in scrubbed text: {scrubbed}"

    assert parsed["amount"] == case["amount"]
    assert parsed["txn_type"] == case["txn_type"]
    assert parsed["mode"] == case["mode"]
    if case["balance"] is not None:
        assert parsed["current_balance"] == case["balance"]
    assert parsed["merchant_normalized"]


def test_scrub_pii_handles_phone_inside_vpa() -> None:
    text = "Rs.120 paid to 9876543210@paytm Ref 556677889900"
    scrubbed = scrub_pii(text)
    assert "9876543210" not in scrubbed
    assert "@paytm" not in scrubbed
    assert "556677889900" not in scrubbed
    assert "[MASKED_PHONE]@[MASKED_VPA]" in scrubbed
    assert "[MASKED_REF]" in scrubbed


def test_make_dedupe_hash_is_deterministic_24_chars() -> None:
    h1 = make_dedupe_hash("user-1", "2026-12-26T10:15:00+00:00", 450, "SWIGGY", "DEBIT")
    h2 = make_dedupe_hash("user-1", "2026-12-26T10:15:00Z", 450.00, "swiggy", "debit")
    h3 = make_dedupe_hash("user-2", "2026-12-26T10:15:00+00:00", 450.00, "SWIGGY", "DEBIT")

    assert len(h1) == 24
    assert h1 == h2
    assert h1 != h3


def test_rebit_validator_rejects_null_and_dummy_fields() -> None:
    valid = {
        "maskedAccNumber": "XXXX5421",
        "linkedAccRef": "HDFC-SAV-001",
        "txnId": "TXN-001",
        "mode": "UPI",
        "type": "DEBIT",
        "amount": 450.0,
        "currentBalance": 12000.0,
        "transactionTimestamp": "2026-12-26T10:00:00+00:00",
        "narration": "UPI/DR/SWIGGY",
        "reference": "REF-001",
    }
    validated = validate_rebit_transaction(valid)
    assert validated["amount"] == 450.0

    bad = {**valid, "maskedAccNumber": "dummy"}
    with pytest.raises(ValueError):
        validate_rebit_transaction(bad)

    bad_null = {**valid, "currentBalance": None}
    with pytest.raises(ValueError):
        validate_rebit_transaction(bad_null)


def test_generate_salaried_india_seed_count_and_lifestyle_creep() -> None:
    txns = generate_salaried_india_seed("test-user-001")
    assert len(txns) >= 250

    hashes = [t["dedupe_hash"] for t in txns]
    assert len(hashes) == len(set(hashes)), "Seed must contain deduplicated transactions"

    df = pd.DataFrame(txns)
    df["ts"] = pd.to_datetime(df["txn_timestamp"], utc=True)
    start = df["ts"].min().normalize()
    df["day_idx"] = (df["ts"].dt.normalize() - start).dt.days

    food_pre = df[(df["category"] == "Food & Dining") & (df["day_idx"] < 120)]
    food_post = df[(df["category"] == "Food & Dining") & (df["day_idx"] >= 120)]

    pre_daily_mean = float(food_pre["amount"].sum()) / 120.0
    post_daily_mean = float(food_post["amount"].sum()) / 60.0
    assert post_daily_mean > 1.4 * pre_daily_mean, (
        f"Expected Days 121-180 Food & Dining daily mean ({post_daily_mean:.2f}) "
        f"> 1.4x Days 1-120 mean ({pre_daily_mean:.2f})"
    )

    # Verify all 7 recurring commitments have low CV < 0.05
    rec_df = df[(df["txn_type"] == "DEBIT") & (df["is_recurring"] == True)]  # noqa: E712
    assert rec_df["merchant_normalized"].nunique() == 7
    for merchant, grp in rec_df.groupby("merchant_normalized"):
        mean_amt = float(grp["amount"].mean())
        cv = float(grp["amount"].std(ddof=0) / mean_amt)
        assert cv < 0.05, f"Recurring merchant {merchant} exceeded CV threshold: {cv:.4f}"


def test_pdf_reconciliation_passes_valid_and_catches_tampered_balance() -> None:
    valid_rows = [
        {"date": "01/12/2026", "narration_raw": "Opening Salary", "debit": 0.0, "credit": 85000.0, "current_balance": 100000.0},
        {"date": "03/12/2026", "narration_raw": "NOBROKER RENT", "debit": 22000.0, "credit": 0.0, "current_balance": 78000.0},
        {"date": "05/12/2026", "narration_raw": "SWIGGY@ICICI", "debit": 450.0, "credit": 0.0, "current_balance": 77550.0},
    ]
    passed, mismatches = reconcile_statement_rows(valid_rows)
    assert passed is True
    assert mismatches == []

    # Intentionally tamper row 2's reported balance by Rs 500
    tampered_rows = [
        valid_rows[0],
        valid_rows[1],
        {**valid_rows[2], "current_balance": 78050.0},
    ]
    passed_t, mismatches_t = reconcile_statement_rows(tampered_rows)
    assert passed_t is False
    assert len(mismatches_t) == 1
    assert mismatches_t[0]["difference"] == 500.0
    assert "@ICICI" not in mismatches_t[0]["narration_scrubbed"]


def test_pdf_parser_raises_422_on_scanned_empty_pdf() -> None:
    fake_page = MagicMock()
    fake_page.extract_text.return_value = "   "
    fake_pdf = MagicMock()
    fake_pdf.pages = [fake_page]
    fake_pdf.__enter__.return_value = fake_pdf
    fake_pdf.__exit__.return_value = False

    with patch("app.ingestion.pdf_parser.pdfplumber.open", return_value=fake_pdf):
        with pytest.raises(HTTPException) as exc_info:
            parse_bank_statement_pdf(b"%PDF-1.4 scanned-image-bytes")
    assert exc_info.value.status_code == 422
