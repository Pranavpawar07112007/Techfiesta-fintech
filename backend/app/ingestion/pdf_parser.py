"""Digital bank e-statement PDF extractor with mathematical balance reconciliation."""

from __future__ import annotations

import io
import re
from datetime import datetime
from typing import Any

from fastapi import HTTPException, status
import pdfplumber

from app.ingestion.parser import normalize_merchant, scrub_pii

# Supports DD/MM/YYYY, DD-MM-YYYY, DD-MM-YY, DD-Mon-YYYY, DD Mon YYYY
_DATE_ANCHOR_RE = re.compile(
    r"^\s*(\d{2}[/-]\d{2}[/-]\d{2,4}|\d{1,2}[\s-][A-Za-z]{3}[\s-]\d{2,4})\b"
)
_NUMBER_RE = re.compile(r"-?[0-9]{1,3}(?:,[0-9]{2,3})*\.[0-9]{2}|-?[0-9]+(?:\.[0-9]{2})?")
_HEADER_WORDS = {"date", "txn date", "value date", "particulars", "narration", "description", "debit", "credit", "balance"}
_BALANCE_TOLERANCE = 0.05


def _parse_money(cell: Any) -> float | None:
    if cell is None:
        return None
    raw = str(cell).strip()
    if not raw or raw in {"-", "--", "NIL", "nil"}:
        return None
    # Strip currency markers & DR/CR tags while preserving sign
    is_dr = bool(re.search(r"\bDR\b", raw, re.IGNORECASE))
    cleaned = re.sub(r"(?:INR|Rs\.?|₹|CR|DR|\s)", "", raw, flags=re.IGNORECASE).replace(",", "")
    try:
        val = float(cleaned)
    except ValueError:
        return None
    if is_dr and val > 0 and "bal" not in raw.lower():
        return -val
    return round(val, 2)


def _parse_date_to_iso(date_str: str) -> str:
    cleaned = re.sub(r"\s+", "-", date_str.strip())
    for fmt in ("%d/%m/%Y", "%d-%m-%Y", "%d/%m/%y", "%d-%m-%y", "%d-%b-%Y", "%d-%b-%y"):
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.strftime("%Y-%m-%dT12:00:00+00:00")
        except ValueError:
            continue
    return date_str.strip()


def _is_header_row(cells: list[str]) -> bool:
    joined = " ".join(c.strip().lower() for c in cells if c)
    hits = sum(1 for hw in _HEADER_WORDS if hw in joined)
    return hits >= 3


def _extract_rows_from_tables(tables: list[list[list[str | None]]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for table in tables:
        for raw_row in table:
            cells = [re.sub(r"\s+", " ", (c or "")).strip() for c in raw_row]
            if not any(cells) or _is_header_row(cells):
                continue

            first = cells[0]
            date_match = _DATE_ANCHOR_RE.match(first)
            if date_match:
                date_str = date_match.group(1)
                # Expected common Indian bank table layout:
                # [Date, Narration, (Ref?), Debit, Credit, Balance] OR [Date, Narration, Amount, Balance]
                non_empty_tail = cells[1:]
                narration = non_empty_tail[0] if non_empty_tail else ""

                # Grab trailing numeric columns (right-to-left: balance, credit, debit)
                numeric_cells: list[tuple[int, float]] = []
                for idx in range(len(cells) - 1, 0, -1):
                    val = _parse_money(cells[idx])
                    if val is not None:
                        numeric_cells.append((idx, val))
                    elif cells[idx] == "" and len(numeric_cells) >= 1 and len(numeric_cells) < 3:
                        continue
                    elif len(numeric_cells) >= 1:
                        break

                balance: float | None = None
                debit = 0.0
                credit = 0.0

                if len(cells) >= 5:
                    # Standard [Date, Narration, ..., Debit, Credit, Balance]
                    balance = _parse_money(cells[-1])
                    raw_credit = _parse_money(cells[-2])
                    raw_debit = _parse_money(cells[-3])
                    credit = max(0.0, raw_credit) if raw_credit is not None else 0.0
                    debit = max(0.0, raw_debit) if raw_debit is not None else 0.0
                    narration = " ".join(c for c in cells[1:-3] if c).strip() or narration
                elif len(cells) == 4:
                    # [Date, Narration, Debit/Credit, Balance]
                    balance = _parse_money(cells[-1])
                    amt = _parse_money(cells[-2])
                    narration = cells[1]
                    if amt is not None:
                        if amt < 0:
                            debit = abs(amt)
                        elif re.search(r"\b(cr|credit|salary|refund|deposit)\b", narration, re.IGNORECASE):
                            credit = amt
                        else:
                            debit = amt

                rows.append(
                    {
                        "date": date_str,
                        "txn_timestamp": _parse_date_to_iso(date_str),
                        "narration_raw": narration,
                        "debit": round(debit, 2),
                        "credit": round(credit, 2),
                        "current_balance": round(balance, 2) if balance is not None else None,
                    }
                )
            elif rows:
                # Continuation row: empty date cell -> append narration to previous row
                continuation = " ".join(c for c in cells if c).strip()
                if continuation:
                    rows[-1]["narration_raw"] = f"{rows[-1]['narration_raw']} {continuation}".strip()
    return rows


def _extract_rows_from_text(text: str) -> list[dict[str, Any]]:
    """Fallback parser for custom-font PDFs where table extraction returns empty."""
    rows: list[dict[str, Any]] = []
    for line in text.splitlines():
        line_clean = line.strip()
        if not line_clean:
            continue
        date_match = _DATE_ANCHOR_RE.match(line_clean)
        if date_match:
            date_str = date_match.group(1)
            rest = line_clean[date_match.end():].strip()
            nums = _NUMBER_RE.findall(rest)
            debit = 0.0
            credit = 0.0
            balance: float | None = None
            narration = rest

            if len(nums) >= 2:
                balance = _parse_money(nums[-1])
                amt_val = _parse_money(nums[-2])
                if amt_val is not None:
                    if amt_val < 0:
                        debit = abs(amt_val)
                    elif re.search(r"\b(cr|credit|neft\s*cr|salary|refund|deposit)\b", rest, re.IGNORECASE):
                        credit = abs(amt_val)
                    else:
                        debit = abs(amt_val)
                cut_idx = rest.find(nums[-2])
                if cut_idx > 0:
                    narration = rest[:cut_idx].strip()

            rows.append(
                {
                    "date": date_str,
                    "txn_timestamp": _parse_date_to_iso(date_str),
                    "narration_raw": narration,
                    "debit": round(debit, 2),
                    "credit": round(credit, 2),
                    "current_balance": round(balance, 2) if balance is not None else None,
                }
            )
        elif rows:
            # Skip obvious page footers
            if not re.match(r"^page\s+\d+", line_clean, re.IGNORECASE):
                rows[-1]["narration_raw"] = f"{rows[-1]['narration_raw']} {line_clean}".strip()
    return rows


def reconcile_statement_rows(rows: list[dict[str, Any]]) -> tuple[bool, list[dict[str, Any]]]:
    """Verify running balance mathematically: abs((prev + credit - debit) - balance) <= 0.05."""
    mismatched: list[dict[str, Any]] = []
    prev_balance: float | None = None

    for idx, row in enumerate(rows):
        cur_bal = row.get("current_balance")
        credit = float(row.get("credit") or 0.0)
        debit = float(row.get("debit") or 0.0)

        if cur_bal is None:
            continue
        cur_bal_f = float(cur_bal)

        if prev_balance is not None:
            expected = round(prev_balance + credit - debit, 2)
            diff = round(abs(expected - cur_bal_f), 2)
            if diff > _BALANCE_TOLERANCE:
                mismatched.append(
                    {
                        "row_index": idx,
                        "date": row.get("date"),
                        "expected_balance": expected,
                        "reported_balance": cur_bal_f,
                        "difference": diff,
                        "narration_scrubbed": scrub_pii(str(row.get("narration_raw", ""))),
                    }
                )
        prev_balance = cur_bal_f

    return (len(mismatched) == 0), mismatched


def parse_bank_statement_pdf(pdf_bytes: bytes) -> dict[str, Any]:
    """Extract & mathematically verify transactions from a digital bank e-statement PDF.

    Raises HTTP 422 if the PDF contains no extractable text (scanned image PDF).
    """
    if not pdf_bytes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Uploaded PDF is empty. Please upload a digital bank e-statement PDF.",
        )

    extracted_rows: list[dict[str, Any]] = []
    all_text_parts: list[str] = []

    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            for page in pdf.pages:
                page_text = (page.extract_text(x_tolerance=2, y_tolerance=3) or "").strip()
                if not page_text:
                    continue
                all_text_parts.append(page_text)

                tables = page.extract_tables() or []
                page_rows = _extract_rows_from_tables(tables) if tables else []
                if not page_rows:
                    page_rows = _extract_rows_from_text(page_text)
                extracted_rows.extend(page_rows)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Could not read PDF file: {exc}. Please upload a valid digital bank e-statement PDF.",
        ) from exc

    if not "".join(all_text_parts).strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                "No selectable text detected in this PDF (appears to be a scanned image). "
                "Please upload a digital bank e-statement PDF for balance-verified extraction."
            ),
        )

    reconciliation_passed, mismatched_rows = reconcile_statement_rows(extracted_rows)

    transactions: list[dict[str, Any]] = []
    for row in extracted_rows:
        credit = float(row.get("credit") or 0.0)
        debit = float(row.get("debit") or 0.0)
        txn_type = "CREDIT" if credit > 0 and debit == 0 else "DEBIT"
        amount = credit if txn_type == "CREDIT" else debit
        raw_narration = str(row.get("narration_raw") or "")
        scrubbed = scrub_pii(raw_narration)
        merchant_norm = normalize_merchant(raw_narration)

        transactions.append(
            {
                "date": row.get("date"),
                "txn_timestamp": row.get("txn_timestamp"),
                "merchant_raw": scrubbed,
                "merchant_normalized": merchant_norm,
                "narration_scrubbed": scrubbed,
                "amount": round(amount, 2),
                "debit": round(debit, 2),
                "credit": round(credit, 2),
                "txn_type": txn_type,
                "mode": "BANK",
                "current_balance": row.get("current_balance"),
                "category": "Transfers & Others",
                "category_confidence": None,
                "category_source": None,
            }
        )

    return {
        "parsed_count": len(transactions),
        "reconciliation_passed": reconciliation_passed,
        "mismatched_rows": mismatched_rows,
        "transactions": transactions,
    }
