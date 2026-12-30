"""Digital bank e-statement PDF extractor with mathematical balance reconciliation.

Handles real Indian bank statement formats (HDFC, SBI, ICICI, Axis, Kotak, Canara,
PNB, BoB, Paytm Payments Bank, etc.) with:
- Header-aware table column detection (never assumes fixed cells[-3:]).
- Strict non-transaction filtering (metadata, IFSC/MICR, disclaimers, summaries,
  opening/closing balance headers, footers).
- Bounded multi-line narration continuation (max 3 lines, stops on boilerplate).
- Hard requirement that real transactions have debit > 0 OR credit > 0.
- Fallback text parser supporting multiple Indian date formats & wrapped amounts.
"""

from __future__ import annotations

import io
import re
from datetime import datetime
from typing import Any

from fastapi import HTTPException, status
import pdfplumber

from app.ingestion.parser import normalize_merchant, scrub_pii

# Supports: DD/MM/YYYY, D/M/YY, DD-MM-YYYY, DD Mon YYYY, DD-Mon-YY, YYYY-MM-DD
_DATE_TOKEN = (
    r"(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}"
    r"|\d{1,2}[\s\-/][A-Za-z]{3}[\s\-/]\d{2,4}"
    r"|\d{4}-\d{2}-\d{2})"
)
_DATE_ANCHOR_RE = re.compile(rf"^\s*(?:\d{{1,4}}\s+)?({_DATE_TOKEN})\b", re.IGNORECASE)
_DATE_CELL_RE = re.compile(rf"^\s*({_DATE_TOKEN})\s*$", re.IGNORECASE)
_DATE_START_RE = re.compile(rf"^\s*({_DATE_TOKEN})\b", re.IGNORECASE)

_NUMBER_RE = re.compile(
    r"(?<!\d)-?(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2}(?:\s*\(?[CcDd][Rr]\)?)?(?!\d)"
)
_BALANCE_TOLERANCE = 0.05

# Lines/rows that are bank boilerplate, NOT transaction continuations
_BOILERPLATE_RE = re.compile(
    r"(?:"
    r"page\s+\d+(?:\s+of\s+\d+)?|"
    r"statement\s+summary|"
    r"account\s+statement|"
    r"opening\s+balance|"
    r"closing\s+balance|"
    r"brought\s+forward|"
    r"carried\s+forward|"
    r"total\s+(?:debits?|credits?|withdrawal|deposit)|"
    r"generated\s+(?:on|by)|"
    r"computer[\s\-]+generated|"
    r"does\s+not\s+require\s+(?:a\s+)?signature|"
    r"registered\s+office|"
    r"branch\s+(?:address|code|name)|"
    r"ifsc(?:\s+code)?|"
    r"micr(?:\s+code)?|"
    r"gstin|"
    r"customer\s+(?:id|care|name)|"
    r"account\s+(?:number|no\.?|type|holder|branch)|"
    r"nomination\s+registered|"
    r"statement\s+period|"
    r"from\s+\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\s+to\s+|"
    r"currency\s*:\s*inr|"
    r"end\s+of\s+statement|"
    r"contents\s+of\s+this\s+statement|"
    r"please\s+verify|"
    r"toll\s*free|"
    r"www\."
    r")",
    re.IGNORECASE,
)

_HEADER_KEYWORDS = (
    "date",
    "txn date",
    "value date",
    "transaction date",
    "particulars",
    "narration",
    "description",
    "remarks",
    "withdrawal",
    "deposit",
    "debit",
    "credit",
    "balance",
)

_MAX_CONTINUATION_LINES = 3
_MAX_NARRATION_CHARS = 240


def _parse_money(cell: Any) -> float | None:
    if cell is None:
        return None
    raw = str(cell).strip()
    if not raw or raw in {"-", "--", "NIL", "nil", "NA", "N/A"}:
        return None
    is_dr = bool(re.search(r"\(?DR\)?\s*$", raw, re.IGNORECASE))
    cleaned = re.sub(r"(?:INR|Rs\.?|₹|\(?CR\)?|\(?DR\)?|\s)", "", raw, flags=re.IGNORECASE).replace(",", "")
    if not cleaned:
        return None
    try:
        val = float(cleaned)
    except ValueError:
        return None
    if is_dr and val > 0 and "bal" not in raw.lower():
        return round(-val, 2)
    return round(val, 2)


def _parse_date_to_iso(date_str: str) -> str:
    cleaned = re.sub(r"[\s/]+", "-", date_str.strip())
    for fmt in (
        "%d-%m-%Y",
        "%d-%m-%y",
        "%d-%b-%Y",
        "%d-%b-%y",
        "%Y-%m-%d",
    ):
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.strftime("%Y-%m-%dT12:00:00+00:00")
        except ValueError:
            continue
    return date_str.strip()


def _is_boilerplate(text: str) -> bool:
    if not text or not text.strip():
        return True
    return bool(_BOILERPLATE_RE.search(text))


def _is_header_row(cells: list[str]) -> bool:
    joined = " ".join(c.strip().lower() for c in cells if c)
    hits = sum(1 for hw in _HEADER_KEYWORDS if hw in joined)
    return hits >= 3


def _detect_column_map(cells: list[str]) -> dict[str, int]:
    """Map semantic column roles from a detected table header row."""
    col_map: dict[str, int] = {}
    for idx, raw in enumerate(cells):
        label = raw.strip().lower()
        if not label:
            continue
        if "date" in label and "value" not in label and "date" not in col_map:
            col_map["date"] = idx
        elif "date" in label and "date" not in col_map:
            col_map["date"] = idx
        elif any(k in label for k in ("narration", "description", "particular", "remark", "detail")) and "narration" not in col_map:
            col_map["narration"] = idx
        elif any(k in label for k in ("withdrawal", "debit", "dr amt", "paid out")) and "debit" not in col_map:
            col_map["debit"] = idx
        elif any(k in label for k in ("deposit", "credit", "cr amt", "paid in")) and "credit" not in col_map:
            col_map["credit"] = idx
        elif "balance" in label and "balance" not in col_map:
            col_map["balance"] = idx
        elif label in {"amount", "txn amount", "transaction amount"} and "amount" not in col_map:
            col_map["amount"] = idx
    return col_map


def _append_narration(row: dict[str, Any], extra: str) -> None:
    if row.get("_cont_count", 0) >= _MAX_CONTINUATION_LINES:
        return
    if _is_boilerplate(extra):
        return
    cur = row["narration_raw"]
    if len(cur) >= _MAX_NARRATION_CHARS:
        return
    merged = f"{cur} {extra}".strip()
    row["narration_raw"] = merged[:_MAX_NARRATION_CHARS].strip()
    row["_cont_count"] = row.get("_cont_count", 0) + 1


def _extract_rows_from_tables(tables: list[list[list[str | None]]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    col_map: dict[str, int] = {}

    for table in tables:
        for raw_row in table:
            cells = [re.sub(r"\s+", " ", (c or "")).strip() for c in raw_row]
            if not any(cells):
                continue

            if _is_header_row(cells):
                detected = _detect_column_map(cells)
                if detected:
                    col_map = detected
                continue

            # Find date cell (prefer detected column, else check col 0..2)
            date_str: str | None = None
            date_idx: int | None = None
            candidate_indices = (
                [col_map["date"]] + [i for i in range(min(3, len(cells))) if i != col_map["date"]]
                if "date" in col_map and col_map["date"] < len(cells)
                else list(range(min(3, len(cells))))
            )
            for idx in candidate_indices:
                m = _DATE_CELL_RE.match(cells[idx]) or _DATE_START_RE.match(cells[idx])
                if m and len(cells[idx]) <= 24:
                    date_str = m.group(1)
                    date_idx = idx
                    break

            joined_row = " ".join(c for c in cells if c).strip()

            if date_str is not None and date_idx is not None:
                # Reject date-bearing header/summary rows (e.g. "01/12/2026 to 26/12/2026")
                if _is_boilerplate(joined_row) and not any(
                    _parse_money(cells[i]) not in (None, 0.0)
                    for i in range(len(cells))
                    if i != date_idx
                ):
                    continue

                debit = 0.0
                credit = 0.0
                balance: float | None = None
                narration = ""

                if col_map and ("debit" in col_map or "credit" in col_map or "amount" in col_map):
                    if "balance" in col_map and col_map["balance"] < len(cells):
                        balance = _parse_money(cells[col_map["balance"]])
                    if "debit" in col_map and col_map["debit"] < len(cells):
                        d_val = _parse_money(cells[col_map["debit"]])
                        debit = abs(d_val) if d_val is not None else 0.0
                    if "credit" in col_map and col_map["credit"] < len(cells):
                        c_val = _parse_money(cells[col_map["credit"]])
                        credit = abs(c_val) if c_val is not None else 0.0
                    if "amount" in col_map and col_map["amount"] < len(cells) and debit == 0 and credit == 0:
                        amt_raw = cells[col_map["amount"]]
                        amt_val = _parse_money(amt_raw)
                        if amt_val is not None:
                            if amt_val < 0:
                                debit = abs(amt_val)
                            elif re.search(r"\b(cr|credit)\b", amt_raw, re.IGNORECASE):
                                credit = abs(amt_val)
                            else:
                                debit = abs(amt_val)
                    if "narration" in col_map and col_map["narration"] < len(cells):
                        narration = cells[col_map["narration"]]
                    else:
                        skip = {date_idx} | {
                            col_map[k] for k in ("debit", "credit", "balance", "amount") if k in col_map
                        }
                        narration = " ".join(cells[i] for i in range(len(cells)) if i not in skip and cells[i]).strip()
                else:
                    # Fallback positional layout (strip trailing empty cells first)
                    if len(cells) >= 5:
                        balance = _parse_money(cells[-1])
                        raw_credit = _parse_money(cells[-2])
                        raw_debit = _parse_money(cells[-3])
                        credit = abs(raw_credit) if raw_credit is not None else 0.0
                        debit = abs(raw_debit) if raw_debit is not None else 0.0
                        narration = " ".join(c for c in cells[date_idx + 1 : -3] if c).strip()
                    elif len(cells) == 4:
                        balance = _parse_money(cells[-1])
                        amt = _parse_money(cells[-2])
                        narration = cells[date_idx + 1] if date_idx + 1 < len(cells) else ""
                        if amt is not None:
                            if amt < 0:
                                debit = abs(amt)
                            elif re.search(r"\b(cr|credit|salary|refund|deposit)\b", narration, re.IGNORECASE):
                                credit = abs(amt)
                            else:
                                debit = abs(amt)

                # CRITICAL: Never emit a row with zero debit AND zero credit
                if debit <= 0 and credit <= 0:
                    continue

                rows.append(
                    {
                        "date": date_str,
                        "txn_timestamp": _parse_date_to_iso(date_str),
                        "narration_raw": narration[:_MAX_NARRATION_CHARS].strip() or "Transaction",
                        "debit": round(debit, 2),
                        "credit": round(credit, 2),
                        "current_balance": round(balance, 2) if balance is not None else None,
                        "_cont_count": 0,
                    }
                )
            elif rows and not _is_boilerplate(joined_row):
                # Only treat short non-monetary text rows as continuations
                has_money = any(_parse_money(c) not in (None, 0.0) for c in cells)
                if not has_money and len(joined_row) <= 120:
                    _append_narration(rows[-1], joined_row)

    for r in rows:
        r.pop("_cont_count", None)
    return rows


def _extract_rows_from_text(text: str) -> list[dict[str, Any]]:
    """Hardened fallback text parser for borderless / custom-font Indian bank PDFs."""
    rows: list[dict[str, Any]] = []
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    prev_balance: float | None = None

    for line_clean in lines:
        if _is_boilerplate(line_clean):
            # Capture opening balance if present on boilerplate line
            if re.search(r"opening\s+balance|brought\s+forward", line_clean, re.IGNORECASE):
                m_nums = _NUMBER_RE.findall(line_clean)
                if m_nums:
                    bal = _parse_money(m_nums[-1])
                    if bal is not None:
                        prev_balance = bal
            continue

        date_match = _DATE_ANCHOR_RE.match(line_clean)
        if date_match:
            date_str = date_match.group(1)
            rest = line_clean[date_match.end() :].strip()
            raw_nums = _NUMBER_RE.findall(rest)
            if len(raw_nums) < 2:
                # Ignore header/date lines without monetary columns
                continue

            # Parse trailing balance + amount
            bal_token = raw_nums[-1]
            amt_token = raw_nums[-2]
            balance = _parse_money(bal_token)
            amt_val = _parse_money(amt_token)

            if amt_val is None or amt_val == 0:
                continue

            # Determine debit vs credit using running balance math when available!
            debit = 0.0
            credit = 0.0
            abs_amt = abs(amt_val)

            if prev_balance is not None and balance is not None:
                if abs((prev_balance + abs_amt) - balance) <= _BALANCE_TOLERANCE:
                    credit = abs_amt
                elif abs((prev_balance - abs_amt) - balance) <= _BALANCE_TOLERANCE:
                    debit = abs_amt

            if debit == 0.0 and credit == 0.0:
                if amt_val < 0 or re.search(r"\(?DR\)?\s*$", amt_token, re.IGNORECASE):
                    debit = abs_amt
                elif re.search(r"\(?CR\)?\s*$", amt_token, re.IGNORECASE):
                    credit = abs_amt
                elif re.search(
                    r"\b(cr|credit|neft\s*cr|imps\s*cr|salary|sal\b|refund|cashback|dividend|interest\s+cr|deposit)\b",
                    rest,
                    re.IGNORECASE,
                ):
                    credit = abs_amt
                else:
                    debit = abs_amt

            cut_idx = rest.rfind(amt_token)
            narration = rest[:cut_idx].strip() if cut_idx > 0 else rest
            narration = re.sub(rf"^\s*{_DATE_TOKEN}\s*", "", narration, flags=re.IGNORECASE).strip()

            if balance is not None:
                prev_balance = balance

            rows.append(
                {
                    "date": date_str,
                    "txn_timestamp": _parse_date_to_iso(date_str),
                    "narration_raw": narration[:_MAX_NARRATION_CHARS].strip() or "Transaction",
                    "debit": round(debit, 2),
                    "credit": round(credit, 2),
                    "current_balance": round(balance, 2) if balance is not None else None,
                    "_cont_count": 0,
                }
            )
        elif rows and len(line_clean) <= 100 and len(_NUMBER_RE.findall(line_clean)) == 0:
            _append_narration(rows[-1], line_clean)

    for r in rows:
        r.pop("_cont_count", None)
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


_UPI_DATE_RE = re.compile(
    r"\b([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b"
)
_UPI_DIRECTION_RE = re.compile(
    r"(Paid\s+to|Received\s+from|Money\s+sent\s+to|Sent\s+to|Refund\s+from|Bill\s+paid\s+to)\s+(.+)",
    re.IGNORECASE,
)
_UPI_AMOUNT_RE = re.compile(
    r"(?:₹|INR|Rs\.?)\s*([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)",
    re.IGNORECASE,
)
_UPI_NOISE_TAIL_RE = re.compile(
    r"\s+(?:DEBIT|CREDIT|Transaction\s+ID|UTR|Paid\s+by|Debited\s+from|Credited\s+to|UPI\s+Transaction|[+\-−]?\s*(?:₹|INR|Rs\.?)).*$",
    re.IGNORECASE,
)


def detect_statement_type(full_text: str) -> str:
    """Distinguish between PhonePe UPI, Google Pay UPI, and Bank statements."""
    low = (full_text or "").lower()
    if "phonepe" in low and ("paid to" in low or "received from" in low or "utr no" in low or "transaction statement" in low):
        return "phonepe"
    if ("google pay" in low or "gpay" in low) and ("paid to" in low or "received from" in low or "upi transaction id" in low):
        return "gpay"
    return "bank"


def _parse_upi_date_to_iso(date_str: str) -> str:
    cleaned = re.sub(r",", "", re.sub(r"\s+", " ", date_str.strip()))
    for fmt in (
        "%b %d %Y",
        "%B %d %Y",
        "%d %b %Y",
        "%d %B %Y",
        "%d/%m/%Y",
        "%d-%m-%Y",
        "%d/%m/%y",
        "%d-%m-%y",
    ):
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.strftime("%Y-%m-%dT12:00:00+00:00")
        except ValueError:
            continue
    return _parse_date_to_iso(date_str)


def _extract_upi_statement_rows(full_text: str) -> list[dict[str, Any]]:
    """Parse PhonePe / Google Pay transaction statement PDFs into clean rows.

    Handles blocks containing:
      - Date (e.g. `Dec 27, 2026` or `27 Dec, 2026`)
      - Direction + Merchant (`Paid to Swiggy` / `Received from Rahul`)
      - Amount (`₹450`, `₹1,250.50`, `DEBIT ₹450`, `CREDIT ₹500`)
    """
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in full_text.splitlines() if ln.strip()]
    rows: list[dict[str, Any]] = []
    i = 0

    while i < len(lines):
        line = lines[i]
        dir_match = _UPI_DIRECTION_RE.search(line)
        if not dir_match:
            i += 1
            continue

        # In Google Pay PDFs, CREDIT entries have a secondary metadata line
        # ("Paid to <Bank> 4821") right after "UPI Transaction ID: ...".
        # Skip it so it is never counted as a duplicate DEBIT transaction.
        if i > 0 and re.search(r"(?:UPI\s+Transaction\s+ID|UTR\s+(?:No|Number))", lines[i - 1], re.IGNORECASE):
            if re.match(r"^\s*Paid\s+to\b", line, re.IGNORECASE):
                i += 1
                continue

        direction_raw = dir_match.group(1).lower()
        merchant_part = dir_match.group(2).strip()
        merchant_clean = _UPI_NOISE_TAIL_RE.sub("", merchant_part).strip(" -:,.|")
        if not merchant_clean or len(merchant_clean) < 2:
            i += 1
            continue

        # Build a tight context window (2 lines before, 3 lines after) to find date & amount
        ctx_before = lines[max(0, i - 2) : i]
        ctx_after = lines[i : min(len(lines), i + 4)]
        ctx_str = " | ".join(ctx_before + ctx_after)

        # Find date (prefer line itself or lines immediately before)
        date_str: str | None = None
        for cand in reversed(ctx_before + [line] + ctx_after[:2]):
            dm = _UPI_DATE_RE.search(cand)
            if dm:
                date_str = dm.group(1)
                break
        if not date_str:
            i += 1
            continue

        # Find amount (prefer current line or lines immediately after)
        amt_val: float | None = None
        for cand in ctx_after:
            am = _UPI_AMOUNT_RE.search(cand)
            if am:
                amt_val = _parse_money(am.group(1))
                if amt_val is not None and amt_val > 0:
                    break
        if amt_val is None or amt_val <= 0:
            i += 1
            continue

        is_credit = (
            "received from" in direction_raw
            or "refund from" in direction_raw
            or (
                re.search(r"\bCREDIT\b", ctx_str, re.IGNORECASE) is not None
                and re.search(r"\bDEBIT\b", ctx_str, re.IGNORECASE) is None
            )
        )
        debit = 0.0 if is_credit else round(abs(amt_val), 2)
        credit = round(abs(amt_val), 2) if is_credit else 0.0

        rows.append(
            {
                "date": date_str,
                "txn_timestamp": _parse_upi_date_to_iso(date_str),
                "narration_raw": merchant_clean[:120],
                "debit": debit,
                "credit": credit,
                "current_balance": None,
            }
        )
        i += 1

    return rows


def parse_bank_statement_pdf(
    pdf_bytes: bytes,
    password: str | None = None,
) -> dict[str, Any]:
    """Extract & verify transactions from a Bank, PhonePe, or Google Pay PDF.

    Auto-detects statement type (`bank`, `phonepe`, or `gpay`).
    Supports optional `password` for encrypted Indian bank e-statements.
    Raises HTTP 422 if the PDF is empty, encrypted with wrong/missing password,
    or contains no extractable text (scanned image PDF).
    """
    if not pdf_bytes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Uploaded PDF is empty. Please upload a digital bank or UPI statement PDF.",
        )

    extracted_rows: list[dict[str, Any]] = []
    all_text_parts: list[str] = []
    statement_type = "bank"

    try:
        open_kwargs: dict[str, Any] = {}
        if password:
            open_kwargs["password"] = password
        with pdfplumber.open(io.BytesIO(pdf_bytes), **open_kwargs) as pdf:
            for page_idx, page in enumerate(pdf.pages):
                page_text = (page.extract_text(x_tolerance=2, y_tolerance=3) or "").strip()
                if not page_text:
                    continue
                all_text_parts.append(page_text)
                if page_idx == 0:
                    statement_type = detect_statement_type(page_text)
                # For bank statements, parse page-by-page immediately so we never
                # hold all tables in RAM (crucial on 512 MB containers).
                if statement_type == "bank":
                    tables = page.extract_tables() or []
                    page_rows = _extract_rows_from_tables(tables) if tables else []
                    if not page_rows:
                        page_rows = _extract_rows_from_text(page_text)
                    extracted_rows.extend(page_rows)
                # Free pdfplumber's per-page object cache to keep memory flat.
                page.flush_cache()
    except HTTPException:
        raise
    except Exception as exc:
        err_lower = str(exc).lower()
        if "password" in err_lower or "encrypt" in err_lower or "decrypt" in err_lower:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="This PDF is password-protected. Enter the statement password (usually DOB or Customer ID) and try again.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Could not read PDF file: {exc}. Please upload a valid digital bank or UPI statement PDF.",
        ) from exc

    full_text = "\n".join(all_text_parts)
    if not full_text.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                "No selectable text detected in this PDF (appears to be a scanned image). "
                "Please upload a digital bank or UPI e-statement PDF."
            ),
        )

    # Re-confirm statement type on full text if page 1 looked generic
    if statement_type == "bank":
        detected_full = detect_statement_type(full_text)
        if detected_full in {"phonepe", "gpay"}:
            statement_type = detected_full
            extracted_rows = []

    if statement_type in {"phonepe", "gpay"}:
        extracted_rows = _extract_upi_statement_rows(full_text)
        # Safety fallback: if UPI regex found nothing, try standard text parser
        if not extracted_rows:
            for page_text in all_text_parts:
                extracted_rows.extend(_extract_rows_from_text(page_text))

    has_balances = any(r.get("current_balance") is not None for r in extracted_rows)
    if has_balances:
        reconciliation_passed, mismatched_rows = reconcile_statement_rows(extracted_rows)
    else:
        reconciliation_passed, mismatched_rows = True, []

    mode_label = "UPI" if statement_type in {"phonepe", "gpay"} else "BANK"
    transactions: list[dict[str, Any]] = []
    for row in extracted_rows:
        credit = float(row.get("credit") or 0.0)
        debit = float(row.get("debit") or 0.0)
        if debit <= 0 and credit <= 0:
            continue
        txn_type = "CREDIT" if credit > 0 and debit == 0 else "DEBIT"
        amount = credit if txn_type == "CREDIT" else debit
        raw_narration = str(row.get("narration_raw") or "")
        scrubbed = scrub_pii(raw_narration)
        # For UPI statements, preserve the clean human-readable merchant name directly
        merchant_norm = (
            re.sub(r"\s+", " ", raw_narration.strip()).upper()[:80]
            if statement_type in {"phonepe", "gpay"}
            else normalize_merchant(raw_narration)
        )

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
                "mode": mode_label,
                "current_balance": row.get("current_balance"),
                "category": "Transfers & Others",
                "category_confidence": None,
                "category_source": None,
            }
        )

    return {
        "statement_type": statement_type,
        "has_running_balance": has_balances,
        "parsed_count": len(transactions),
        "reconciliation_passed": reconciliation_passed,
        "mismatched_rows": mismatched_rows,
        "transactions": transactions,
    }
