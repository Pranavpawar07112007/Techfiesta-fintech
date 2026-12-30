"""Multi-channel ingestion orchestration (ReBIT AA demo, PDF, Gmail sync, SMS webhook).

Handles Supabase persistence compatible with the repository's live schema
(backend/supabase/schema.sql) and gracefully delegates to Pranav's app.ml.*
modules when merged, falling back to safe deterministic defaults otherwise.
"""

from __future__ import annotations

import base64
from collections import Counter
from datetime import datetime, timezone
import re
import secrets
from typing import Any

from fastapi import HTTPException, status
import httpx
import pandas as pd
from postgrest.exceptions import APIError
from supabase import Client

from app.core.db_errors import raise_database_error
from app.ingestion.parser import make_dedupe_hash, normalize_merchant, parse_indian_alert, scrub_pii
from app.ingestion.pdf_parser import parse_bank_statement_pdf
from app.ingestion.rebit_aa import generate_salaried_india_seed

# Official Indian bank alert domains allowed for Gmail alert sync
OFFICIAL_BANK_ALERT_DOMAINS: tuple[str, ...] = (
    "alerts@axis.bank.in",
    "cc.statements@axis.bank.in",
    "@hdfcbank.com",
    "@hdfcbank.net",
    "@sbi.co.in",
    "@icicibank.com",
)

_GMAIL_SEARCH_QUERY = (
    "(from:alerts@axis.bank.in OR from:cc.statements@axis.bank.in "
    "OR from:@hdfcbank.com OR from:@hdfcbank.net "
    "OR from:@sbi.co.in OR from:@icicibank.com)"
)

_ALLOWED_TXN_SOURCES = {"manual", "csv", "image", "pdf", "sms", "upi", "bank"}
_TXN_TYPE_TO_DB = {"CREDIT": "income", "DEBIT": "expense", "TRANSFER": "transfer"}
_CADENCE_TO_DB_FREQ = {"weekly": "weekly", "monthly": "monthly", "yearly": "annual", "annual": "annual"}


def _safe_categorize(
    merchant_raw: str,
    narration: str,
    amount: float,
    txn_type: str,
    user_rules: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Use Pranav's live 3-tier ML categorizer if available, else safe keyword fallback."""
    try:
        from app.ml.categorizer import categorize_transaction

        return categorize_transaction(
            merchant_raw=merchant_raw,
            narration=narration,
            amount=amount,
            txn_type=txn_type,
            user_rules=user_rules,
        )
    except (ImportError, FileNotFoundError):
        norm = normalize_merchant(merchant_raw or narration)
        if user_rules:
            norm_u = norm.upper()
            for pat, cat in user_rules.items():
                p = pat.strip().upper()
                if p and (p == norm_u or p in norm_u):
                    return {
                        "merchant_normalized": norm,
                        "category": cat,
                        "confidence": 1.0,
                        "source": "rule",
                        "needs_review": False,
                    }

        haystack = f"{norm} {narration.upper()}"
        fallback_rules: tuple[tuple[str, str], ...] = (
            ("SWIGGY", "Food & Dining"),
            ("ZOMATO", "Food & Dining"),
            ("BLINKIT", "Food & Dining"),
            ("ZEPTO", "Food & Dining"),
            ("UBER", "Transportation"),
            ("OLA", "Transportation"),
            ("AMAZON", "Shopping & Retail"),
            ("FLIPKART", "Shopping & Retail"),
            ("NETFLIX", "Entertainment & Recreation"),
            ("SPOTIFY", "Entertainment & Recreation"),
            ("BESCOM", "Utilities & Services"),
            ("AIRTEL", "Utilities & Services"),
            ("NOBROKER", "Housing & Rent"),
            ("HOME LOAN", "Financial Services"),
            ("HOMELN", "Financial Services"),
            ("ZERODHA", "Financial Services"),
        )
        if txn_type.upper() == "CREDIT" and any(k in haystack for k in ("SALARY", "PAYROLL", "DIVIDEND")):
            return {
                "merchant_normalized": norm,
                "category": "Income",
                "confidence": 1.0,
                "source": "rule",
                "needs_review": False,
            }
        for kw, cat in fallback_rules:
            if kw in haystack:
                return {
                    "merchant_normalized": norm,
                    "category": cat,
                    "confidence": 0.9,
                    "source": "rule",
                    "needs_review": False,
                }
        return {
            "merchant_normalized": norm,
            "category": "Income" if txn_type.upper() == "CREDIT" else "Transfers & Others",
            "confidence": 0.55,
            "source": "rule",
            "needs_review": True,
        }


def _safe_detect_recurring(df: pd.DataFrame) -> list[dict[str, Any]]:
    try:
        from app.ml.recurring import detect_recurring_payments

        return detect_recurring_payments(df)
    except ImportError:
        if df is None or df.empty or "is_recurring" not in df.columns:
            return []
        rec_df = df[(df["txn_type"] == "DEBIT") & (df["is_recurring"] == True)]  # noqa: E712
        items: list[dict[str, Any]] = []
        for merchant, grp in rec_df.groupby("merchant_normalized"):
            if len(grp) >= 3:
                avg_amt = round(float(grp["amount"].mean()), 2)
                std_amt = float(grp["amount"].std(ddof=0))
                cv = round(std_amt / avg_amt, 4) if avg_amt > 0 else 0.0
                items.append(
                    {
                        "merchant_normalized": str(merchant),
                        "cadence": "monthly",
                        "avg_amount": avg_amt,
                        "amount_cv": cv,
                        "billing_day": int(pd.to_datetime(grp["txn_timestamp"]).dt.day.median()),
                        "next_due_date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                        "is_emi": bool(re.search(r"\b(EMI|LOAN|ACH|NACH)\b", str(merchant), re.I)),
                    }
                )
        return items


def _safe_health_score(df: pd.DataFrame, liquid_cash: float, recurring_bills: list[dict[str, Any]]) -> float:
    try:
        from app.ml.health_score import compute_health_score_from_df

        res = compute_health_score_from_df(df=df, liquid_cash=liquid_cash, recurring_bills=recurring_bills)
        return float(res.get("overall_score", 0.0))
    except ImportError:
        return 78.5 if not df.empty else 0.0


def _load_user_rules(client: Client, user_id: str) -> dict[str, str]:
    try:
        res = client.table("merchant_rules").select("*").eq("user_id", user_id).execute()
    except APIError:
        return {}
    rules: dict[str, str] = {}
    for row in res.data or []:
        pattern = row.get("merchant_name") or row.get("merchant_pattern")
        category = row.get("category")
        if pattern and category:
            rules[str(pattern)] = str(category)
    return rules


def _load_existing_dedupe_hashes(client: Client, user_id: str) -> set[str]:
    try:
        res = client.table("transactions").select("metadata").eq("user_id", user_id).execute()
    except APIError:
        return set()
    hashes: set[str] = set()
    for row in res.data or []:
        meta = row.get("metadata") or {}
        if isinstance(meta, dict) and meta.get("dedupe_hash"):
            hashes.add(str(meta["dedupe_hash"]))
    return hashes


def _to_db_transaction_row(
    user_id: str,
    account_id: str | None,
    txn: dict[str, Any],
    source: str,
) -> dict[str, Any]:
    """Map canonical FinSaathi transaction dict to backend/supabase/schema.sql columns."""
    safe_source = source if source in _ALLOWED_TXN_SOURCES else "bank"
    txn_type_upper = str(txn.get("txn_type") or "DEBIT").upper()
    db_type = _TXN_TYPE_TO_DB.get(txn_type_upper, "expense")
    narration = str(txn.get("narration_scrubbed") or txn.get("merchant_raw") or "Transaction").strip()
    merchant_norm = str(txn.get("merchant_normalized") or "UNKNOWN").strip()
    category = str(txn.get("category") or "Transfers & Others").strip()

    metadata = {
        "dedupe_hash": txn.get("dedupe_hash"),
        "external_txn_id": txn.get("external_txn_id"),
        "txn_type": txn_type_upper,
        "mode": txn.get("mode") or "OTHERS",
        "current_balance": txn.get("current_balance"),
        "merchant_raw": txn.get("merchant_raw") or narration,
        "merchant_normalized": merchant_norm,
        "narration_scrubbed": narration,
        "category_confidence": txn.get("category_confidence"),
        "category_source": txn.get("category_source"),
        "is_recurring": bool(txn.get("is_recurring", False)),
    }

    row: dict[str, Any] = {
        "user_id": user_id,
        "description": narration or merchant_norm,
        "merchant_name": merchant_norm,
        "amount": round(abs(float(txn.get("amount") or 0.0)), 2),
        "category": category,
        "txn_timestamp": txn.get("txn_timestamp") or datetime.now(timezone.utc).isoformat(),
        "transaction_type": db_type,
        "payment_method": txn.get("mode") or "OTHERS",
        "source": safe_source,
        "metadata": metadata,
    }
    if account_id:
        row["account_id"] = account_id
    return row


def _get_or_create_demo_account(client: Client, user_id: str, balance: float) -> str:
    try:
        existing = (
            client.table("accounts")
            .select("id")
            .eq("user_id", user_id)
            .eq("name", "HDFC Savings (ReBIT AA v2.0)")
            .limit(1)
            .execute()
        )
        if existing.data:
            acc_id = str(existing.data[0]["id"])
            client.table("accounts").update({"balance": round(balance, 2)}).eq("id", acc_id).eq("user_id", user_id).execute()
            return acc_id

        created = (
            client.table("accounts")
            .insert(
                {
                    "user_id": user_id,
                    "name": "HDFC Savings (ReBIT AA v2.0)",
                    "account_type": "savings",
                    "balance": round(balance, 2),
                    "currency": "INR",
                }
            )
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)

    if not created.data:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to create ReBIT demo account in Supabase",
        )
    return str(created.data[0]["id"])


def ingest_rebit_demo(client: Client, user_id: str, persona: str = "salaried_in_drift") -> dict[str, Any]:
    """Seed ReBIT AA v2.0.0 180-day Indian INR/UPI ledger and compute recurring + health summary."""
    seed_txns = generate_salaried_india_seed(user_id=user_id)
    ending_balance = float(seed_txns[-1]["current_balance"]) if seed_txns else 0.0
    account_id = _get_or_create_demo_account(client, user_id, ending_balance)

    existing_hashes = _load_existing_dedupe_hashes(client, user_id)
    to_insert = [
        _to_db_transaction_row(user_id, account_id, txn, source="bank")
        for txn in seed_txns
        if txn["dedupe_hash"] not in existing_hashes
    ]

    inserted_count = 0
    chunk_size = 100
    try:
        for i in range(0, len(to_insert), chunk_size):
            chunk = to_insert[i : i + chunk_size]
            res = client.table("transactions").insert(chunk).execute()
            inserted_count += len(res.data or chunk)
    except APIError as exc:
        raise_database_error(exc)

    df = pd.DataFrame(seed_txns)
    recurring = _safe_detect_recurring(df)

    # Persist detected recurring obligations cleanly
    for item in recurring:
        cadence = str(item.get("cadence") or "monthly").lower()
        sub_row = {
            "user_id": user_id,
            "merchant_name": item["merchant_normalized"],
            "avg_amount": round(float(item["avg_amount"]), 2),
            "frequency": _CADENCE_TO_DB_FREQ.get(cadence, "monthly"),
            "next_expected_at": item.get("next_due_date"),
            "currency": "INR",
        }
        try:
            client.table("subscriptions").upsert(sub_row, on_conflict="user_id,merchant_name").execute()
        except APIError:
            pass

    health_score = _safe_health_score(df, ending_balance, recurring)

    return {
        "account_id": account_id,
        "inserted_txns": inserted_count,
        "recurring_detected": len(recurring),
        "health_score": round(health_score, 1),
    }


def ingest_pdf_statement(
    client: Client,
    user_id: str,
    pdf_bytes: bytes,
    account_id: str | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Parse PDF bank statement, categorize rows, verify balance proof, and persist."""
    parsed = parse_bank_statement_pdf(pdf_bytes, password=password)
    user_rules = _load_user_rules(client, user_id)
    existing_hashes = _load_existing_dedupe_hashes(client, user_id)

    db_rows: list[dict[str, Any]] = []
    enriched_txns: list[dict[str, Any]] = []
    cat_cache: dict[tuple[str, str], dict[str, Any]] = {}

    for txn in parsed["transactions"]:
        cache_key = (str(txn["merchant_raw"]).strip().upper(), str(txn["txn_type"]))
        cat_res = cat_cache.get(cache_key)
        if cat_res is None:
            cat_res = _safe_categorize(
                merchant_raw=txn["merchant_raw"],
                narration=txn["narration_scrubbed"],
                amount=float(txn["amount"]),
                txn_type=str(txn["txn_type"]),
                user_rules=user_rules,
            )
            cat_cache[cache_key] = cat_res
        txn_enriched = {
            **txn,
            "merchant_normalized": cat_res["merchant_normalized"],
            "category": cat_res["category"],
            "category_confidence": cat_res["confidence"],
            "category_source": cat_res["source"],
            "dedupe_hash": make_dedupe_hash(
                user_id,
                str(txn["txn_timestamp"]),
                float(txn["amount"]),
                str(cat_res["merchant_normalized"]),
                str(txn["txn_type"]),
            ),
        }
        enriched_txns.append(txn_enriched)
        if txn_enriched["dedupe_hash"] not in existing_hashes and txn_enriched["amount"] > 0:
            txn_source = "upi" if parsed.get("statement_type") in {"phonepe", "gpay"} else "pdf"
            db_rows.append(_to_db_transaction_row(user_id, account_id, txn_enriched, source=txn_source))
            existing_hashes.add(txn_enriched["dedupe_hash"])

    if db_rows:
        try:
            for i in range(0, len(db_rows), 500):
                client.table("transactions").insert(db_rows[i : i + 500]).execute()
        except APIError as exc:
            raise_database_error(exc)

    # Auto-reconcile linked account balance when math verification passes
    balance_updated = False
    new_balance: float | None = None
    if account_id and parsed["reconciliation_passed"] and enriched_txns:
        closing_vals = [
            float(t["current_balance"])
            for t in enriched_txns
            if t.get("current_balance") is not None
        ]
        if closing_vals:
            new_balance = round(closing_vals[-1], 2)
            try:
                client.table("accounts").update({"balance": new_balance}).eq(
                    "id", account_id
                ).eq("user_id", user_id).execute()
                balance_updated = True
            except APIError:
                pass

    return {
        "statement_type": parsed.get("statement_type", "bank"),
        "has_running_balance": parsed.get("has_running_balance", False),
        "parsed_count": parsed["parsed_count"],
        "inserted_count": len(db_rows),
        "reconciliation_passed": parsed["reconciliation_passed"],
        "mismatched_rows": parsed["mismatched_rows"],
        "balance_updated": balance_updated,
        "new_balance": new_balance,
        "transactions": enriched_txns[:500],
    }


def ingest_csv_statement(
    client: Client,
    user_id: str,
    csv_bytes: bytes,
    account_id: str | None = None,
) -> dict[str, Any]:
    """Parse an Indian bank CSV statement, categorize via ML, dedupe, and persist."""
    import csv
    import io

    from app.ingestion.pdf_parser import _parse_date_to_iso, _parse_money, reconcile_statement_rows

    if not csv_bytes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Uploaded CSV file is empty.",
        )

    text = None
    for enc in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            text = csv_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not decode CSV file encoding.",
        )

    reader = list(csv.reader(io.StringIO(text)))
    if len(reader) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="CSV file must contain a header row and at least one transaction row.",
        )

    # Locate actual header row within first 15 lines (Indian bank CSVs often have metadata lines)
    header_idx = 0
    col_map: dict[str, int] = {}
    for idx, row in enumerate(reader[:15]):
        lowered = [c.strip().lower() for c in row]
        tmp: dict[str, int] = {}
        for ci, label in enumerate(lowered):
            if "date" in label and "value" not in label and "date" not in tmp:
                tmp["date"] = ci
            elif "date" in label and "date" not in tmp:
                tmp["date"] = ci
            elif any(k in label for k in ("narration", "description", "particular", "remark", "detail")) and "narration" not in tmp:
                tmp["narration"] = ci
            elif any(k in label for k in ("withdrawal", "debit", "dr amt")) and "debit" not in tmp:
                tmp["debit"] = ci
            elif any(k in label for k in ("deposit", "credit", "cr amt")) and "credit" not in tmp:
                tmp["credit"] = ci
            elif "balance" in label and "balance" not in tmp:
                tmp["balance"] = ci
            elif label in {"amount", "txn amount", "transaction amount"} and "amount" not in tmp:
                tmp["amount"] = ci
        if "date" in tmp and ("debit" in tmp or "credit" in tmp or "amount" in tmp):
            header_idx = idx
            col_map = tmp
            break

    if not col_map:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not detect Date and Debit/Credit/Amount columns in this CSV.",
        )

    raw_rows: list[dict[str, Any]] = []
    for row in reader[header_idx + 1 :]:
        if not row or not any(c.strip() for c in row):
            continue
        date_str = row[col_map["date"]].strip() if col_map["date"] < len(row) else ""
        if not date_str:
            continue
        narration = (
            row[col_map["narration"]].strip()
            if "narration" in col_map and col_map["narration"] < len(row)
            else ""
        )
        debit = 0.0
        credit = 0.0
        balance = (
            _parse_money(row[col_map["balance"]])
            if "balance" in col_map and col_map["balance"] < len(row)
            else None
        )
        if "debit" in col_map and col_map["debit"] < len(row):
            d_val = _parse_money(row[col_map["debit"]])
            debit = abs(d_val) if d_val is not None else 0.0
        if "credit" in col_map and col_map["credit"] < len(row):
            c_val = _parse_money(row[col_map["credit"]])
            credit = abs(c_val) if c_val is not None else 0.0
        if "amount" in col_map and col_map["amount"] < len(row) and debit == 0 and credit == 0:
            amt_raw = row[col_map["amount"]]
            amt_val = _parse_money(amt_raw)
            if amt_val is not None:
                if amt_val < 0:
                    debit = abs(amt_val)
                elif re.search(r"\b(cr|credit)\b", amt_raw, re.IGNORECASE):
                    credit = abs(amt_val)
                else:
                    debit = abs(amt_val)

        if debit <= 0 and credit <= 0:
            continue

        raw_rows.append(
            {
                "date": date_str,
                "txn_timestamp": _parse_date_to_iso(date_str),
                "narration_raw": narration or "Transaction",
                "debit": round(debit, 2),
                "credit": round(credit, 2),
                "current_balance": round(balance, 2) if balance is not None else None,
            }
        )

    reconciliation_passed, mismatched_rows = reconcile_statement_rows(raw_rows)
    user_rules = _load_user_rules(client, user_id)
    existing_hashes = _load_existing_dedupe_hashes(client, user_id)

    db_rows: list[dict[str, Any]] = []
    enriched_txns: list[dict[str, Any]] = []

    for r in raw_rows:
        txn_type = "CREDIT" if r["credit"] > 0 and r["debit"] == 0 else "DEBIT"
        amount = r["credit"] if txn_type == "CREDIT" else r["debit"]
        scrubbed = scrub_pii(r["narration_raw"])
        cat_res = _safe_categorize(
            merchant_raw=scrubbed,
            narration=scrubbed,
            amount=float(amount),
            txn_type=txn_type,
            user_rules=user_rules,
        )
        txn_enriched = {
            "date": r["date"],
            "txn_timestamp": r["txn_timestamp"],
            "merchant_raw": scrubbed,
            "merchant_normalized": cat_res["merchant_normalized"],
            "narration_scrubbed": scrubbed,
            "amount": round(float(amount), 2),
            "debit": r["debit"],
            "credit": r["credit"],
            "txn_type": txn_type,
            "mode": "BANK",
            "current_balance": r["current_balance"],
            "category": cat_res["category"],
            "category_confidence": cat_res["confidence"],
            "category_source": cat_res["source"],
            "dedupe_hash": make_dedupe_hash(
                user_id,
                str(r["txn_timestamp"]),
                float(amount),
                str(cat_res["merchant_normalized"]),
                txn_type,
            ),
        }
        enriched_txns.append(txn_enriched)
        if txn_enriched["dedupe_hash"] not in existing_hashes and txn_enriched["amount"] > 0:
            db_rows.append(_to_db_transaction_row(user_id, account_id, txn_enriched, source="csv"))
            existing_hashes.add(txn_enriched["dedupe_hash"])

    if db_rows:
        try:
            for i in range(0, len(db_rows), 500):
                client.table("transactions").insert(db_rows[i : i + 500]).execute()
        except APIError as exc:
            raise_database_error(exc)

    balance_updated = False
    new_balance: float | None = None
    if account_id and reconciliation_passed and enriched_txns:
        closing_vals = [
            float(t["current_balance"])
            for t in enriched_txns
            if t.get("current_balance") is not None
        ]
        if closing_vals:
            new_balance = round(closing_vals[-1], 2)
            try:
                client.table("accounts").update({"balance": new_balance}).eq(
                    "id", account_id
                ).eq("user_id", user_id).execute()
                balance_updated = True
            except APIError:
                pass

    return {
        "parsed_count": len(enriched_txns),
        "reconciliation_passed": reconciliation_passed,
        "mismatched_rows": mismatched_rows,
        "balance_updated": balance_updated,
        "new_balance": new_balance,
        "transactions": enriched_txns,
    }


def _decode_gmail_body(payload: dict[str, Any]) -> str:
    """Recursively extract plain-text body from a Gmail API message payload."""
    body_data = (payload.get("body") or {}).get("data")
    if body_data:
        try:
            return base64.urlsafe_b64decode(body_data + "==").decode("utf-8", errors="ignore")
        except Exception:
            pass
    for part in payload.get("parts") or []:
        mime = str(part.get("mimeType") or "")
        if mime == "text/plain":
            text = _decode_gmail_body(part)
            if text:
                return text
    for part in payload.get("parts") or []:
        text = _decode_gmail_body(part)
        if text:
            return text
    return ""


def _is_official_bank_sender(sender: str) -> bool:
    s = sender.strip().lower()
    return any(domain in s for domain in OFFICIAL_BANK_ALERT_DOMAINS)


def ingest_gmail_alerts(
    client: Client,
    user_id: str,
    gmail_access_token: str,
    max_messages: int = 50,
) -> dict[str, Any]:
    """Fetch official Indian bank email alerts from Gmail API, parse, scrub, dedupe, and store."""
    headers = {"Authorization": f"Bearer {gmail_access_token}"}
    user_rules = _load_user_rules(client, user_id)
    existing_hashes = _load_existing_dedupe_hashes(client, user_id)

    synced_count = 0
    duplicates_skipped = 0
    categories_counter: Counter[str] = Counter()
    db_rows: list[dict[str, Any]] = []

    try:
        with httpx.Client(timeout=20.0) as http:
            list_resp = http.get(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                headers=headers,
                params={"q": _GMAIL_SEARCH_QUERY, "maxResults": max(1, min(int(max_messages), 100))},
            )
            if list_resp.status_code == 401:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Gmail access token is invalid or expired.",
                )
            if list_resp.status_code >= 400:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"Gmail API error ({list_resp.status_code}).",
                )

            messages = list_resp.json().get("messages") or []
            for msg_ref in messages:
                msg_id = msg_ref.get("id")
                if not msg_id:
                    continue
                msg_resp = http.get(
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{msg_id}",
                    headers=headers,
                    params={"format": "full"},
                )
                if msg_resp.status_code >= 400:
                    continue
                msg = msg_resp.json()
                payload = msg.get("payload") or {}
                hdrs = {
                    str(h.get("name", "")).lower(): str(h.get("value", ""))
                    for h in payload.get("headers") or []
                }
                sender = hdrs.get("from", "")
                if sender and not _is_official_bank_sender(sender):
                    continue

                raw_text = _decode_gmail_body(payload) or str(msg.get("snippet") or "")
                parsed = parse_indian_alert(raw_text)
                if parsed["amount"] <= 0:
                    continue

                internal_ms = msg.get("internalDate")
                if internal_ms:
                    ts_iso = datetime.fromtimestamp(int(internal_ms) / 1000.0, tz=timezone.utc).isoformat()
                else:
                    ts_iso = datetime.now(timezone.utc).isoformat()

                cat_res = _safe_categorize(
                    merchant_raw=parsed["merchant_raw"],
                    narration=parsed["narration_scrubbed"],
                    amount=float(parsed["amount"]),
                    txn_type=parsed["txn_type"],
                    user_rules=user_rules,
                )
                dedupe_hash = make_dedupe_hash(
                    user_id,
                    ts_iso,
                    float(parsed["amount"]),
                    str(cat_res["merchant_normalized"]),
                    parsed["txn_type"],
                )
                if dedupe_hash in existing_hashes:
                    duplicates_skipped += 1
                    continue

                existing_hashes.add(dedupe_hash)
                categories_counter[str(cat_res["category"])] += 1
                db_rows.append(
                    _to_db_transaction_row(
                        user_id,
                        None,
                        {
                            **parsed,
                            "external_txn_id": f"GMAIL-{msg_id}",
                            "dedupe_hash": dedupe_hash,
                            "merchant_normalized": cat_res["merchant_normalized"],
                            "category": cat_res["category"],
                            "category_confidence": cat_res["confidence"],
                            "category_source": cat_res["source"],
                            "txn_timestamp": ts_iso,
                        },
                        source="bank",
                    )
                )
    except HTTPException:
        raise
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to contact Gmail API: {exc}",
        ) from exc

    if db_rows:
        try:
            client.table("transactions").insert(db_rows).execute()
            synced_count = len(db_rows)
        except APIError as exc:
            raise_database_error(exc)

    return {
        "synced_count": synced_count,
        "duplicates_skipped": duplicates_skipped,
        "categories_assigned": dict(categories_counter),
    }


def ingest_sms_webhook(
    service_client: Client,
    webhook_secret: str,
    sender: str,
    body: str,
    received_at: str | None = None,
) -> dict[str, Any]:
    """Authenticate webhook secret via service client, scrub PII, categorize, dedupe, insert, and update balance."""
    secret_clean = (webhook_secret or "").strip()
    if not secret_clean:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-Webhook-Secret header",
        )

    try:
        profile_res = (
            service_client.table("profiles")
            .select("user_id,webhook_secret")
            .eq("webhook_secret", secret_clean)
            .limit(1)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)

    rows = profile_res.data or []
    if not rows or not secrets.compare_digest(str(rows[0].get("webhook_secret") or ""), secret_clean):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid X-Webhook-Secret header",
        )

    user_id = str(rows[0]["user_id"])
    parsed = parse_indian_alert(body)
    ts_iso = (received_at or "").strip() or datetime.now(timezone.utc).isoformat()
    user_rules = _load_user_rules(service_client, user_id)

    cat_res = _safe_categorize(
        merchant_raw=parsed["merchant_raw"],
        narration=parsed["narration_scrubbed"],
        amount=float(parsed["amount"]),
        txn_type=parsed["txn_type"],
        user_rules=user_rules,
    )
    scrubbed_narration = scrub_pii(body)

    dedupe_hash = make_dedupe_hash(
        user_id,
        ts_iso,
        float(parsed["amount"]),
        str(cat_res["merchant_normalized"]),
        parsed["txn_type"],
    )
    existing_hashes = _load_existing_dedupe_hashes(service_client, user_id)
    if dedupe_hash in existing_hashes:
        return {
            "status": "duplicate",
            "transaction_id": None,
            "category": str(cat_res["category"]),
            "scrubbed_narration": scrubbed_narration,
        }

    # Find user's primary account (if any) to attach transaction & update balance
    account_id: str | None = None
    try:
        acc_res = (
            service_client.table("accounts")
            .select("id,balance")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
        )
        acc_rows = acc_res.data or []
        if acc_rows:
            account_id = str(acc_rows[0]["id"])
            if parsed["current_balance"] is not None:
                new_balance = round(float(parsed["current_balance"]), 2)
            else:
                cur_bal = float(acc_rows[0].get("balance") or 0.0)
                delta = float(parsed["amount"]) if parsed["txn_type"] == "CREDIT" else -float(parsed["amount"])
                new_balance = round(cur_bal + delta, 2)
            service_client.table("accounts").update({"balance": new_balance}).eq("id", account_id).eq("user_id", user_id).execute()
    except APIError:
        pass

    db_row = _to_db_transaction_row(
        user_id,
        account_id,
        {
            **parsed,
            "dedupe_hash": dedupe_hash,
            "merchant_normalized": cat_res["merchant_normalized"],
            "narration_scrubbed": scrubbed_narration,
            "category": cat_res["category"],
            "category_confidence": cat_res["confidence"],
            "category_source": cat_res["source"],
            "txn_timestamp": ts_iso,
        },
        source="sms",
    )
    db_row["metadata"]["sender"] = scrub_pii(sender)

    try:
        insert_res = service_client.table("transactions").insert(db_row).execute()
    except APIError as exc:
        raise_database_error(exc)

    inserted_id = str(insert_res.data[0]["id"]) if insert_res.data else None
    return {
        "status": "ingested",
        "transaction_id": inserted_id,
        "category": str(cat_res["category"]),
        "scrubbed_narration": scrubbed_narration,
    }
