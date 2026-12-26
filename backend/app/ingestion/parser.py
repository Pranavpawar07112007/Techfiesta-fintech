"""Deterministic Indian banking/UPI PII scrubber, alert parser, and deduplicator.

All PII redaction is regex-based and executes locally before any text is stored
or passed to downstream ML or LLM modules.
"""

from __future__ import annotations

import hashlib
import re
from typing import Any

# Official Indian bank alert email domains (kept intact during VPA masking)
_BANK_EMAIL_DOMAIN_RE = re.compile(
    r"^(?:hdfcbank|icicibank|sbi|axis\.bank|axisbank|kotak|canarabank|yesbank|indusind)\b",
    re.IGNORECASE,
)

# 1. Ref / UTR / UPI transaction IDs (must run before generic digit masking)
_REF_ID_RE = re.compile(
    r"\b(?P<label>UPI\s*Ref(?:\s*No\.?)?|UTR(?:\s*No\.?)?|RRN|Txn\s*ID|Transaction\s*ID|Ref(?:\s*No\.?)?)"
    r"[\s:=-]+(?P<value>[A-Za-z0-9]{8,24})\b",
    re.IGNORECASE,
)

# 2. Account / Card references with explicit labels (handles XX1234, ...1234, full digits)
_ACC_LABEL_RE = re.compile(
    r"(?P<label>\b(?:A/c(?:\s*No\.?)?|Acct(?:\s*No\.?)?|Account(?:\s*No\.?)?|Acc(?:\s*No\.?)?|Card(?:\s*(?:No\.?|ending(?:\s+in)?))?))"
    r"[\s:=-]*(?P<value>(?:[Xx*•.]{2,}\s*\d{2,6}|\d{4}[\s-]?\d{4}[\s-]?\d{4}(?:[\s-]?\d{1,4})?|\d{6,18}))\b",
    re.IGNORECASE,
)

# 3. Standalone card numbers (12-16 digits grouped with spaces/hyphens)
_CARD_GROUPED_RE = re.compile(r"\b(?:\d{4}[\s-]){2,3}\d{4}\b")

# 4. Standalone long bank account numbers (11-18 contiguous digits)
_LONG_ACC_DIGITS_RE = re.compile(r"\b\d{11,18}\b")

# 5. UPI VPA handles (merchant@okicici, 9876543210@ybl, name.1@hdfcbank)
_UPI_VPA_RE = re.compile(
    r"(?P<user>[A-Za-z0-9._-]{2,64})@(?P<handle>[A-Za-z0-9.-]{2,32})",
)

# 6. 10-digit Indian mobile numbers (optional +91 / 91 prefix)
_INDIAN_PHONE_RE = re.compile(
    r"(?<!\w)(?:\+91[\s-]?|91[\s-])?[6-9]\d{9}(?!\w)"
)

# Currency & amount extraction (supports Indian comma grouping e.g. 1,42,550.00)
_AMOUNT_RE = re.compile(
    r"(?:INR|Rs\.?|₹)\s*([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)",
    re.IGNORECASE,
)

_BALANCE_RE = re.compile(
    r"(?:Avl\.?\s*(?:Bal|Balance|Lmt|Limit)|Available\s*(?:Bal|Balance)|Bal(?:ance)?|Closing\s*Bal)"
    r"[\s:=-]*(?:is\s+)?(?:INR|Rs\.?|₹)?\s*"
    r"([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)",
    re.IGNORECASE,
)

_DEBIT_RE = re.compile(
    r"\b(?:debited|spent|paid|withdrawn|sent|deducted|purchase|auto-?debit|ach\s*d-?)\b",
    re.IGNORECASE,
)
_CREDIT_RE = re.compile(
    r"\b(?:credited|received|deposited|refund|salary|reversed|cashback)\b",
    re.IGNORECASE,
)

_MODE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("UPI", re.compile(r"\bUPI\b|@[A-Za-z0-9]+", re.IGNORECASE)),
    ("NEFT", re.compile(r"\bNEFT\b", re.IGNORECASE)),
    ("IMPS", re.compile(r"\bIMPS\b", re.IGNORECASE)),
    ("RTGS", re.compile(r"\bRTGS\b", re.IGNORECASE)),
    ("ACH", re.compile(r"\b(?:ACH|NACH|ECS|AUTO-?DEBIT)\b", re.IGNORECASE)),
    ("CARD", re.compile(r"\b(?:CARD|POS|DEBIT\s*CARD|CREDIT\s*CARD|ATM)\b", re.IGNORECASE)),
)

_MERCHANT_EXTRACT_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\bVPA\s+([A-Za-z0-9._-]+@[A-Za-z0-9.-]+)", re.IGNORECASE),
    re.compile(r"\b(?:to|at|towards|for|info|from|by)\s+([A-Za-z0-9][A-Za-z0-9 &._*/@-]{1,60}?)(?=\s+(?:on|via|ref|utr|rrn|avl|bal|upi\s*ref|txn|if|call|sms|not|\.\s|$)|[.,]|$)", re.IGNORECASE),
    re.compile(r"\bACH\s*D?-\s*([A-Za-z0-9][A-Za-z0-9 &._-]{1,50}?)(?=[-\s]+\d|\s+debited|$)", re.IGNORECASE),
    re.compile(r"\b(?:NEFT|IMPS|RTGS)[/\s-]+([A-Za-z0-9][A-Za-z0-9 &._-]{1,50}?)(?=\s+(?:UTR|Ref|on|credited|debited)|[.,]|$)", re.IGNORECASE),
)

_PREFIX_STRIP_RE = re.compile(
    r"^(?:(?:UPI|ACH|NACH|IMPS|NEFT|RTGS|POS|ECS|ATM|MB|IB|CR|DR)(?:/|\s+|-)+)+",
    re.IGNORECASE,
)


def _replace_vpa(match: re.Match[str]) -> str:
    user = match.group("user")
    handle = match.group("handle")
    # Preserve official bank email domains if an email header leaks into body text
    if "." in handle and _BANK_EMAIL_DOMAIN_RE.match(handle):
        return match.group(0)
    # Already masked placeholder
    if handle == "[MASKED_VPA]":
        return match.group(0)
    return f"{user}@[MASKED_VPA]"


def scrub_pii(text: str) -> str:
    """Deterministically redact Indian account/card numbers, UPI VPAs, Ref/UTR IDs, and phones."""
    if not text:
        return ""

    cleaned = str(text)

    # Mask Ref / UTR / UPI txn IDs first so labeled IDs stay readable
    cleaned = _REF_ID_RE.sub(lambda m: f"{m.group('label')} [MASKED_REF]", cleaned)

    # Mask labeled account and card references
    cleaned = _ACC_LABEL_RE.sub(lambda m: f"{m.group('label')} [MASKED_ACC]", cleaned)

    # Mask standalone grouped card numbers and long account numbers
    cleaned = _CARD_GROUPED_RE.sub("[MASKED_ACC]", cleaned)
    cleaned = _LONG_ACC_DIGITS_RE.sub("[MASKED_ACC]", cleaned)

    # Mask UPI VPA handles (merchant@okicici -> merchant@[MASKED_VPA])
    cleaned = _UPI_VPA_RE.sub(_replace_vpa, cleaned)

    # Mask 10-digit Indian mobile numbers (including inside merchant@VPA prefixes like 9876543210@[MASKED_VPA])
    cleaned = _INDIAN_PHONE_RE.sub("[MASKED_PHONE]", cleaned)

    # Collapse redundant whitespace
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def normalize_merchant(raw: str) -> str:
    """Normalize raw Indian UPI/bank narration or merchant strings for matching & ML."""
    if not raw:
        return "UNKNOWN"

    text = str(raw).strip()
    # Remove UPI VPA domain suffix
    text = re.sub(r"@[A-Za-z0-9._-]+", " ", text)
    # Remove masked placeholders if present
    text = re.sub(r"\[MASKED_[A-Z]+\]", " ", text, flags=re.IGNORECASE)
    # Repeatedly strip banking prefixes (UPI/DR/1234/, ACH/, POS , etc.)
    text = _PREFIX_STRIP_RE.sub("", text)
    text = re.sub(r"^(?:DR|CR|\d{3,})[/\s-]+", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\b(?:REF|UTR|RRN|TXN)\s*(?:NO\.?)?[\s:=-]*[A-Za-z0-9]+\b", " ", text, flags=re.IGNORECASE)
    # Replace separators with spaces and remove long numeric tokens
    text = re.sub(r"[/|_*]+", " ", text)
    text = re.sub(r"\b\d{5,}\b", " ", text)
    text = re.sub(r"[^A-Za-z0-9.&' -]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip().upper()
    return text[:80] if text else "UNKNOWN"


def _parse_amount(raw: str) -> float:
    try:
        return round(float(raw.replace(",", "")), 2)
    except (TypeError, ValueError):
        return 0.0


def _detect_mode(text: str) -> str:
    for mode, pattern in _MODE_PATTERNS:
        if pattern.search(text):
            return mode
    return "OTHERS"


def _detect_txn_type(text: str) -> str:
    has_debit = bool(_DEBIT_RE.search(text))
    has_credit = bool(_CREDIT_RE.search(text))
    if has_credit and not has_debit:
        return "CREDIT"
    if has_debit and not has_credit:
        return "DEBIT"
    if has_credit and has_debit:
        # Use whichever verb appears earlier in the alert sentence
        d_pos = _DEBIT_RE.search(text).start()  # type: ignore[union-attr]
        c_pos = _CREDIT_RE.search(text).start()  # type: ignore[union-attr]
        return "CREDIT" if c_pos < d_pos else "DEBIT"
    return "DEBIT"


def _extract_merchant_raw(text: str) -> str:
    for pattern in _MERCHANT_EXTRACT_PATTERNS:
        match = pattern.search(text)
        if match:
            candidate = match.group(1).strip(" .,-:/")
            if candidate and not re.fullmatch(r"(?:INR|RS\.?|₹|A/C|ACCT|CARD)", candidate, re.IGNORECASE):
                return candidate
    # Fallback: scrubbed snippet without leading currency/noise
    return text[:60].strip()


def parse_indian_alert(text: str) -> dict[str, Any]:
    """Parse an Indian bank SMS or email alert into a structured, PII-scrubbed dict."""
    raw = str(text or "").strip()
    narration_scrubbed = scrub_pii(raw)

    # Extract balance first so we can distinguish transaction amount from balance amount
    balance_match = _BALANCE_RE.search(raw)
    current_balance = _parse_amount(balance_match.group(1)) if balance_match else None

    amount = 0.0
    amount_matches = list(_AMOUNT_RE.finditer(raw))
    if amount_matches:
        for m in amount_matches:
            if balance_match and m.start() >= balance_match.start() and m.end() <= balance_match.end():
                continue
            amount = _parse_amount(m.group(1))
            if amount > 0:
                break
        if amount == 0.0:
            amount = _parse_amount(amount_matches[0].group(1))

    txn_type = _detect_txn_type(raw)
    mode = _detect_mode(raw)
    merchant_raw_original = _extract_merchant_raw(raw)
    merchant_normalized = normalize_merchant(merchant_raw_original)
    # Never leak raw VPA/account/phone digits out through merchant_raw
    merchant_raw_safe = scrub_pii(merchant_raw_original)

    return {
        "amount": amount,
        "current_balance": current_balance,
        "txn_type": txn_type,
        "mode": mode,
        "merchant_raw": merchant_raw_safe,
        "merchant_normalized": merchant_normalized,
        "narration_scrubbed": narration_scrubbed,
    }


def make_dedupe_hash(
    user_id: str,
    ts_iso: str,
    amount: float,
    merchant_norm: str,
    txn_type: str,
) -> str:
    """Create a deterministic 24-char SHA-256 hex prefix for idempotent imports."""
    normalized_ts = str(ts_iso or "").strip()[:19]
    try:
        amt_str = f"{float(amount):.2f}"
    except (TypeError, ValueError):
        amt_str = "0.00"
    payload = "|".join(
        [
            str(user_id or "").strip(),
            normalized_ts,
            amt_str,
            str(merchant_norm or "").strip().upper(),
            str(txn_type or "").strip().upper(),
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]
