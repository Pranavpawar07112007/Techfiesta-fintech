"""ReBIT Account Aggregator (Deposit FI Type Schema v2.0.0) validator & 180-day seeder."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from math import isfinite
from typing import Any

import numpy as np

from app.ingestion.parser import make_dedupe_hash, normalize_merchant, scrub_pii

REQUIRED_REBIT_FIELDS: tuple[str, ...] = (
    "maskedAccNumber",
    "linkedAccRef",
    "txnId",
    "mode",
    "amount",
    "currentBalance",
    "transactionTimestamp",
    "narration",
    "reference",
)

_ALLOWED_REBIT_MODES = {"UPI", "NEFT", "IMPS", "RTGS", "ACH", "CARD", "FT", "ATM", "OTHERS"}
_ALLOWED_TXN_TYPES = {"DEBIT", "CREDIT"}
_DUMMY_VALUES = {"", "null", "none", "n/a", "na", "dummy", "unknown", "placeholder", "-"}


def validate_rebit_transaction(record: dict[str, Any]) -> dict[str, Any]:
    """Validate mandatory ReBIT AA Deposit FI Type Schema v2.0.0 fields.

    Raises ValueError if any mandatory field is missing, null, empty, dummy,
    or contains non-finite numeric values.
    """
    if not isinstance(record, dict):
        raise ValueError("ReBIT transaction record must be a dict")

    missing: list[str] = []
    for field in REQUIRED_REBIT_FIELDS:
        val = record.get(field)
        if val is None:
            missing.append(field)
            continue
        if isinstance(val, str) and val.strip().lower() in _DUMMY_VALUES:
            missing.append(field)
    if missing:
        raise ValueError(f"ReBIT v2.0.0 validation failed; invalid/missing fields: {', '.join(missing)}")

    mode = str(record["mode"]).strip().upper()
    if mode not in _ALLOWED_REBIT_MODES:
        raise ValueError(f"Invalid ReBIT transaction mode: {mode}")

    txn_type = str(record.get("type", "DEBIT")).strip().upper()
    if txn_type not in _ALLOWED_TXN_TYPES:
        raise ValueError(f"Invalid ReBIT transaction type: {txn_type}")

    amount = float(record["amount"])
    current_balance = float(record["currentBalance"])
    if not isfinite(amount) or amount <= 0:
        raise ValueError(f"ReBIT amount must be a positive finite number, got {record['amount']}")
    if not isfinite(current_balance):
        raise ValueError(f"ReBIT currentBalance must be finite, got {record['currentBalance']}")

    # Validate ISO-8601 timestamp
    ts_str = str(record["transactionTimestamp"]).strip()
    datetime.fromisoformat(ts_str.replace("Z", "+00:00"))

    return {
        **record,
        "mode": mode,
        "type": txn_type,
        "amount": round(amount, 2),
        "currentBalance": round(current_balance, 2),
    }


def generate_salaried_india_seed(
    user_id: str,
    end_date: datetime | None = None,
) -> list[dict[str, Any]]:
    """Generate a deterministic 180-day Indian INR/UPI ReBIT v2.0.0 ledger (~273 txns).

    Features:
      - Monthly salary on Day 1: Rs 85,000 NEFT INFOSYS LTD SALARY
      - 7 recurring monthly obligations (low CV < 0.05)
      - Daily variable UPI spend with a 1.65x Food & Dining + Shopping
        lifestyle-creep shift starting Day 121 so Model 5 ADWIN fires cleanly.
    """
    rng = np.random.default_rng(42)

    anchor_end = (
        end_date.astimezone(timezone.utc)
        if end_date is not None
        else datetime.now(timezone.utc).replace(hour=12, minute=0, second=0, microsecond=0)
    )
    start_date = (anchor_end - timedelta(days=179)).replace(hour=0, minute=0, second=0, microsecond=0)

    masked_acc = "XXXX5421"
    linked_ref = "HDFC-SAV-REBIT-2026"

    # Weighted variable merchants ensuring realistic Indian UPI spending
    food_merchants: list[tuple[str, str, float, float]] = [
        ("UPI/DR/{ref}/SWIGGY@YBL", "Food & Dining", 220.0, 520.0),
        ("UPI/DR/{ref}/ZOMATO@OKICICI", "Food & Dining", 260.0, 590.0),
        ("UPI/DR/{ref}/ZEPTO@OKAXIS", "Food & Dining", 180.0, 440.0),
        ("UPI/DR/{ref}/BLINKIT@OKHDFC", "Food & Dining", 210.0, 480.0),
    ]
    transport_merchants: list[tuple[str, str, float, float]] = [
        ("UPI/DR/{ref}/UBER@OKICICI", "Transportation", 140.0, 420.0),
        ("UPI/DR/{ref}/OLA@OKAXIS", "Transportation", 120.0, 380.0),
    ]
    shopping_merchants: list[tuple[str, str, float, float]] = [
        ("UPI/DR/{ref}/AMAZON RETAIL@APL", "Shopping & Retail", 450.0, 1450.0),
        ("UPI/DR/{ref}/FLIPKART@YBL", "Shopping & Retail", 400.0, 1300.0),
    ]

    raw_events: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()
    seq = 1000

    for day_idx in range(180):
        current_dt = start_date + timedelta(days=day_idx)
        day_num = current_dt.day
        is_creep_period = day_idx >= 120

        # Day 1: Monthly salary inflow
        if day_num == 1:
            seq += 1
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=9, minute=15),
                    "type": "CREDIT",
                    "mode": "NEFT",
                    "amount": 85000.00,
                    "narration": f"NEFT CR-{seq}/INFOSYS LTD SALARY/REF {seq}981234",
                    "category": "Income",
                    "is_recurring": True,
                }
            )

        # 7 monthly recurring commitments
        if day_num == 3:
            seq += 1
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=10, minute=5),
                    "type": "DEBIT",
                    "mode": "UPI",
                    "amount": 22000.00,
                    "narration": f"UPI/DR/{seq}/NOBROKER RENT@OKHDFC",
                    "category": "Housing & Rent",
                    "is_recurring": True,
                }
            )
        if day_num == 5:
            seq += 1
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=8, minute=30),
                    "type": "DEBIT",
                    "mode": "ACH",
                    "amount": 15200.00,
                    "narration": f"ACH/HDFC HOME LOAN EMI/REF {seq}442100",
                    "category": "Financial Services",
                    "is_recurring": True,
                }
            )
        if day_num == 7:
            seq += 1
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=11, minute=0),
                    "type": "DEBIT",
                    "mode": "ACH",
                    "amount": 10000.00,
                    "narration": f"ACH/ZERODHA COIN SIP/REF {seq}551200",
                    "category": "Financial Services",
                    "is_recurring": True,
                }
            )
        if day_num == 10:
            seq += 1
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=14, minute=10),
                    "type": "DEBIT",
                    "mode": "CARD",
                    "amount": 649.00,
                    "narration": f"POS NETFLIX.COM MUMBAI REF {seq}660011",
                    "category": "Entertainment & Recreation",
                    "is_recurring": True,
                }
            )
        if day_num == 12:
            seq += 1
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=15, minute=20),
                    "type": "DEBIT",
                    "mode": "CARD",
                    "amount": 119.00,
                    "narration": f"POS SPOTIFY INDIA MUMBAI REF {seq}770022",
                    "category": "Entertainment & Recreation",
                    "is_recurring": True,
                }
            )
        if day_num == 18:
            seq += 1
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=16, minute=0),
                    "type": "DEBIT",
                    "mode": "UPI",
                    "amount": 999.00,
                    "narration": f"UPI/DR/{seq}/AIRTEL BROADBAND@OKAXIS",
                    "category": "Utilities & Services",
                    "is_recurring": True,
                }
            )
        if day_num == 20:
            seq += 1
            jitter = float(rng.uniform(-90.0, 90.0))
            elec_amt = round(2200.0 + jitter, 2)
            raw_events.append(
                {
                    "ts": current_dt.replace(hour=17, minute=30),
                    "type": "DEBIT",
                    "mode": "UPI",
                    "amount": elec_amt,
                    "narration": f"UPI/DR/{seq}/BESCOM ELECTRICITY@YBL",
                    "category": "Utilities & Services",
                    "is_recurring": True,
                }
            )

        # Daily Food & Dining variable spend (most days, ~1.65x creep after Day 120)
        if rng.random() < (0.82 if not is_creep_period else 0.90):
            seq += 1
            idx = int(rng.integers(0, len(food_merchants)))
            tmpl, cat, lo, hi = food_merchants[idx]
            amt = float(rng.uniform(lo, hi))
            if is_creep_period:
                amt *= 1.65
            raw_events.append(
                {
                    "ts": current_dt.replace(
                        hour=int(rng.integers(12, 22)),
                        minute=int(rng.integers(0, 60)),
                    ),
                    "type": "DEBIT",
                    "mode": "UPI",
                    "amount": round(amt, 2),
                    "narration": tmpl.format(ref=f"{seq}{int(rng.integers(100, 999))}"),
                    "category": cat,
                    "is_recurring": False,
                }
            )

        # Occasional Transportation debit
        if rng.random() < 0.25:
            seq += 1
            idx = int(rng.integers(0, len(transport_merchants)))
            tmpl, cat, lo, hi = transport_merchants[idx]
            amt = float(rng.uniform(lo, hi))
            raw_events.append(
                {
                    "ts": current_dt.replace(
                        hour=int(rng.integers(8, 21)),
                        minute=int(rng.integers(0, 60)),
                    ),
                    "type": "DEBIT",
                    "mode": "UPI",
                    "amount": round(amt, 2),
                    "narration": tmpl.format(ref=f"{seq}{int(rng.integers(100, 999))}"),
                    "category": cat,
                    "is_recurring": False,
                }
            )

        # Occasional Shopping & Retail debit (1.65x creep after Day 120)
        if rng.random() < (0.14 if not is_creep_period else 0.24):
            seq += 1
            idx = int(rng.integers(0, len(shopping_merchants)))
            tmpl, cat, lo, hi = shopping_merchants[idx]
            amt = float(rng.uniform(lo, hi))
            if is_creep_period:
                amt *= 1.65
            raw_events.append(
                {
                    "ts": current_dt.replace(
                        hour=int(rng.integers(11, 23)),
                        minute=int(rng.integers(0, 60)),
                    ),
                    "type": "DEBIT",
                    "mode": "UPI",
                    "amount": round(amt, 2),
                    "narration": tmpl.format(ref=f"{seq}{int(rng.integers(100, 999))}"),
                    "category": cat,
                    "is_recurring": False,
                }
            )

    raw_events.sort(key=lambda e: e["ts"])

    # Compute running balance starting from a healthy Indian salaried cushion
    running_balance = 125000.00
    records: list[dict[str, Any]] = []

    for idx, ev in enumerate(raw_events, start=1):
        amt = round(float(ev["amount"]), 2)
        if ev["type"] == "CREDIT":
            running_balance = round(running_balance + amt, 2)
        else:
            running_balance = round(running_balance - amt, 2)

        ts_iso = ev["ts"].isoformat()
        merchant_norm = normalize_merchant(ev["narration"])
        narration_scrubbed = scrub_pii(ev["narration"])
        dedupe_hash = make_dedupe_hash(user_id, ts_iso, amt, merchant_norm, ev["type"])
        if dedupe_hash in seen_hashes:
            continue
        seen_hashes.add(dedupe_hash)

        rebit_doc = validate_rebit_transaction(
            {
                "maskedAccNumber": masked_acc,
                "linkedAccRef": linked_ref,
                "txnId": f"AA-TXN-{idx:05d}",
                "mode": ev["mode"],
                "type": ev["type"],
                "amount": amt,
                "currentBalance": running_balance,
                "transactionTimestamp": ts_iso,
                "narration": ev["narration"],
                "reference": f"REF-{idx:05d}-IN",
            }
        )

        records.append(
            {
                **rebit_doc,
                "external_txn_id": rebit_doc["txnId"],
                "dedupe_hash": dedupe_hash,
                "txn_type": rebit_doc["type"],
                "current_balance": rebit_doc["currentBalance"],
                "merchant_raw": scrub_pii(ev["narration"]),
                "merchant_normalized": merchant_norm,
                "narration_scrubbed": narration_scrubbed,
                "category": ev["category"],
                "category_confidence": 1.0,
                "category_source": "rule",
                "is_recurring": bool(ev["is_recurring"]),
                "txn_timestamp": ts_iso,
            }
        )

    return records
