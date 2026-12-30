"""Shared text preprocessing for Model 1 training and runtime inference.

Keeping normalization and feature-input construction in one module prevents
training/serving skew between ml_training/train_categorizer.py and
backend/app/ml/categorizer.py.
"""

from __future__ import annotations

import math
import re

# Known Indian UPI bank VPA handles (also covered by general @handle regex)
_KNOWN_VPA_HANDLES = (
    "okicici",
    "ybl",
    "oksbi",
    "okaxis",
    "okhdfcbank",
    "paytm",
    "ibl",
    "axl",
    "apl",
    "upi",
    "icici",
    "hdfcbank",
    "sbi",
    "kotak",
    "axisbank",
    "indus",
    "barodampay",
    "cnrb",
    "jupiteraxis",
    "sliceaxis",
    "fbl",
    "freecharge",
)

_VPA_HANDLE_RE = re.compile(r"@[A-Za-z0-9._-]+")
_TRAILING_HANDLE_RE = re.compile(
    r"(?:^|[\s/\-_])(?:" + "|".join(_KNOWN_VPA_HANDLES) + r")(?=$|[\s/\-_])",
    re.IGNORECASE,
)

# Payment rail / narration prefixes stripped during merchant normalization
_MERCHANT_PREFIX_RE = re.compile(
    r"^(?:\s*(?:TO\s+TRANSFER|BY\s+TRANSFER|TRANSFER\s+TO|TRANSFER\s+FROM|"
    r"UPI|DR|CR|ACH|NACH|IMPS|NEFT|RTGS|POS|ECOM|MBK|IBK|MMT|BIL|ATM|WDL|"
    r"INB|DEB|CRED|PAY|TXN|REF|UTR)\s*[\-/:,\s]*)+",
    re.IGNORECASE,
)

# UTR / Ref / account digit runs (>= 4 standalone digits) and #invoice tags
_INVOICE_TAG_RE = re.compile(r"#\s*\d+\b")
_LONG_DIGITS_RE = re.compile(r"\b\d{4,}\b|\d{6,}")
# General digit noise removed before TF-IDF to prevent PII vocabulary leakage
_ALL_DIGITS_RE = re.compile(r"\d+")
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PUNCT_RE = re.compile(r"[^A-Z0-9&\s]+")
_MULTI_SPACE_RE = re.compile(r"\s+")

# Common Indian banking abbreviations expanded for the model
_ABBREVIATIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bSAL\b"), "SALARY"),
    (re.compile(r"\bELEC\b"), "ELECTRICITY"),
    (re.compile(r"\bHOMELN\b"), "HOME LOAN"),
    (re.compile(r"\bAUTOLN\b"), "AUTO LOAN"),
    (re.compile(r"\bPERSLN\b"), "PERSONAL LOAN"),
    (re.compile(r"\bLN\b"), "LOAN"),
    (re.compile(r"\bINS\b"), "INSURANCE"),
    (re.compile(r"\bPHARM\b"), "PHARMACY"),
    (re.compile(r"\bMED\b"), "MEDICAL"),
    (re.compile(r"\bHOSP\b"), "HOSPITAL"),
    (re.compile(r"\bRECH\b"), "RECHARGE"),
    (re.compile(r"\bSUBS\b"), "SUBSCRIPTION"),
    (re.compile(r"\bTXFR\b|\bTFR\b"), "TRANSFER"),
    (re.compile(r"\bWDL\b"), "ATM WITHDRAWAL"),
    (re.compile(r"\bMNT\b|\bMAINT\b"), "MAINTENANCE"),
    (re.compile(r"\bINT\b"), "INTEREST"),
    (re.compile(r"\bDIV\b"), "DIVIDEND"),
)

# Standalone mode signals preserved during model input construction
_MODE_TOKENS = frozenset({"UPI", "NEFT", "IMPS", "ACH", "NACH", "EMI", "ATM", "POS"})


def _amount_bucket(amount: float | None) -> str | None:
    if amount is None:
        return None
    try:
        value = float(amount)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value) or value <= 0:
        return None
    if value < 250:
        return "__AMT_MICRO__"
    if value < 1500:
        return "__AMT_SMALL__"
    if value < 10000:
        return "__AMT_MED__"
    if value <= 50000:
        return "__AMT_LARGE__"
    return "__AMT_XL__"


def _txn_type_token(txn_type: str | None) -> str | None:
    if not txn_type:
        return None
    norm = txn_type.strip().upper()
    if norm in {"CREDIT", "CR", "INCOME"}:
        return "__CREDIT__"
    if norm in {"DEBIT", "DR", "EXPENSE"}:
        return "__DEBIT__"
    return None


_SBI_UPI_MERCHANT_RE = re.compile(
    r"UPI\s*/\s*(?:DR|CR)\s*/\s*[^/\s]+\s*/\s*([^/]+)",
    re.IGNORECASE,
)
_LEADING_DATE_RE = re.compile(
    r"^\s*\d{1,2}\s*[/-]\s*\d{1,2}(?:\s*[/-]\s*\d{2,4})?\b",
    re.IGNORECASE,
)
_LEADING_SHORT_DATE_RE = re.compile(r"^\s*\d{1,2}\s+\d{1,2}\b")
_BRANCH_TAIL_RE = re.compile(r"\b(?:AT|BRANCH)\s+[A-Z0-9\s\-]+$", re.IGNORECASE)
_BANK_CODE_NOISE = frozenset({
    "DR", "CR", "UPI", "ACH", "NACH", "IMPS", "NEFT", "RTGS", "POS",
    "TO", "BY", "DEP", "WDL", "TFR", "TXN", "REF", "PAYM", "PAYTM",
    "GPAY", "VYAPAR", "PHONEPE", "SBIN", "YESB", "UTIB", "HDFC", "ICIC",
    "KKBK", "CNRB", "BARB", "PUNB", "AIRP", "PYTM", "IDFB", "INDB",
    "MAHB", "IBKL", "UBIN", "IOBA", "CBIN", "BKID", "UCBA", "PSIB",
})
_QR_NOISE_RE = re.compile(r"\b(?:PAYTMQR\w*|GPAY\w*|VYAPAR\w*|Q\d{4,}\w*)\b", re.IGNORECASE)


def normalize_merchant(raw: str) -> str:
    """Normalize a raw Indian bank/UPI merchant string for matching & display.

    Extracts the clean merchant name from SBI/HDFC/ICICI slash-delimited UPI
    narrations (`UPI/DR/<ref>/<MERCHANT>/<IFSC>/...`), strips dates, branch
    tails (`AT KHARADI MAGARPATTA`), UTR/Ref numbers (>= 4 digits), VPA handles,
    [MASKED_*] tokens, and bank/QR noise.
    """
    if not raw:
        return "UNKNOWN"

    text = raw.strip()
    # Direct extraction for standard Indian bank slash-delimited UPI strings
    upi_match = _SBI_UPI_MERCHANT_RE.search(text)
    if upi_match:
        extracted = upi_match.group(1).strip()
        if extracted and "MASKED" not in extracted.upper():
            text = extracted

    # Strip PII mask placeholders so merchant names stay clean
    text = re.sub(r"\[?MASKED[_\s][A-Z]+\]?", " ", text, flags=re.IGNORECASE)
    text = _VPA_HANDLE_RE.sub(" ", text)
    text = _LEADING_DATE_RE.sub(" ", text)
    text = _LEADING_SHORT_DATE_RE.sub(" ", text)
    text = _INVOICE_TAG_RE.sub(" ", text)
    text = _LONG_DIGITS_RE.sub(" ", text)
    text = _QR_NOISE_RE.sub(" ", text)
    text = text.replace("/", " / ")
    text = text.replace("-", " - ")

    # Repeatedly strip leading payment rail prefixes and separators
    cleaned = text.upper()
    cleaned = _BRANCH_TAIL_RE.sub(" ", cleaned).strip()
    for _ in range(3):
        updated = _MERCHANT_PREFIX_RE.sub("", cleaned).strip(" /-:.,")
        if updated == cleaned:
            break
        cleaned = updated

    cleaned = _TRAILING_HANDLE_RE.sub(" ", cleaned)
    cleaned = _LONG_DIGITS_RE.sub(" ", cleaned)
    cleaned = _PUNCT_RE.sub(" ", cleaned)
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned).strip()

    # Remove dangling bank IFSC codes, rail markers, and pure digits
    tokens = [
        tok for tok in cleaned.split()
        if tok not in _BANK_CODE_NOISE and not tok.isdigit()
    ]
    result = " ".join(tokens).strip()
    if not result:
        result = cleaned
    return result or "UNKNOWN"


def build_model_input(
    text: str,
    amount: float | None = None,
    txn_type: str | None = None,
) -> str:
    """Build sanitized, token-enriched text for TF-IDF categorization.

    - Strips emails, VPA handles, and all digit runs (preventing PII leakage).
    - Preserves Indian banking mode signals: UPI, NEFT, IMPS, ACH, NACH, EMI, ATM, POS.
    - Expands common abbreviations: SAL -> SALARY, ELEC -> ELECTRICITY, HOMELN -> HOME LOAN.
    - Prepends __CREDIT__/__DEBIT__ and amount bucket tokens when available.
    """
    raw = (text or "").strip()
    raw = _EMAIL_RE.sub(" ", raw)
    raw = _VPA_HANDLE_RE.sub(" ", raw)
    raw = _LONG_DIGITS_RE.sub(" ", raw)
    raw = _ALL_DIGITS_RE.sub(" ", raw)

    upper = raw.upper()
    upper = _PUNCT_RE.sub(" ", upper)
    upper = _MULTI_SPACE_RE.sub(" ", upper).strip()

    # Expand banking abbreviations before assembling tokens
    for pattern, replacement in _ABBREVIATIONS:
        upper = pattern.sub(replacement, upper)

    # Keep informative words and payment mode signals
    tokens: list[str] = []
    for tok in upper.split():
        if tok in _MODE_TOKENS or len(tok) >= 2:
            tokens.append(tok)

    prefix_tokens: list[str] = []
    t_tok = _txn_type_token(txn_type)
    if t_tok:
        prefix_tokens.append(t_tok)
    a_tok = _amount_bucket(amount)
    if a_tok:
        prefix_tokens.append(a_tok)

    combined = " ".join(prefix_tokens + tokens)
    return _MULTI_SPACE_RE.sub(" ", combined).strip()
