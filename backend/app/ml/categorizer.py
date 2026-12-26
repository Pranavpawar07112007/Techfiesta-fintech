"""Model 1 Runtime: 3-Tier Hybrid Indian UPI Transaction Categorizer.

Tier 1 (source="rule", confidence=1.0):
    1. User-defined merchant rules (exact/substring match on merchant_normalized)
    2. Curated high-precision Indian merchant dictionary
    3. CREDIT + salary/dividend narration heuristic -> Income

Tier 2 (source="tfidf"):
    Lazy-loaded scikit-learn FeatureUnion(word+char) + LogisticRegression artifact
    (backend/app/ml/artifacts/txn_categorizer_in.joblib)

Tier 3 (needs_review gate):
    needs_review = (confidence < 0.72)
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import joblib

from app.ml.text_utils import build_model_input, normalize_merchant

_ARTIFACT_PATH = Path(__file__).resolve().parent / "artifacts" / "txn_categorizer_in.joblib"
_REVIEW_THRESHOLD = 0.72

_MODEL_CACHE: Any | None = None

# High-precision curated Indian merchant keyword -> canonical category
_CURATED_MERCHANT_RULES: tuple[tuple[str, str], ...] = (
    # Food & Dining
    ("SWIGGY", "Food & Dining"),
    ("ZOMATO", "Food & Dining"),
    ("BLINKIT", "Food & Dining"),
    ("ZEPTO", "Food & Dining"),
    ("BIGBASKET", "Food & Dining"),
    ("DMART", "Food & Dining"),
    ("DOMINOS", "Food & Dining"),
    ("STARBUCKS", "Food & Dining"),
    ("MCDONALD", "Food & Dining"),
    ("KFC", "Food & Dining"),
    ("HALDIRAM", "Food & Dining"),
    # Transportation
    ("UBER", "Transportation"),
    ("OLA CABS", "Transportation"),
    ("RAPIDO", "Transportation"),
    ("NAMMA YATRI", "Transportation"),
    ("IRCTC", "Transportation"),
    ("FASTAG", "Transportation"),
    ("INDIGO", "Transportation"),
    ("MAKEMYTRIP", "Transportation"),
    ("INDIANOIL", "Transportation"),
    ("IOCL", "Transportation"),
    ("BPCL", "Transportation"),
    ("HPCL", "Transportation"),
    # Shopping & Retail
    ("AMAZON RETAIL", "Shopping & Retail"),
    ("AMZN MKTP", "Shopping & Retail"),
    ("FLIPKART", "Shopping & Retail"),
    ("MYNTRA", "Shopping & Retail"),
    ("AJIO", "Shopping & Retail"),
    ("MEESHO", "Shopping & Retail"),
    ("NYKAA", "Shopping & Retail"),
    ("CROMA", "Shopping & Retail"),
    ("DECATHLON", "Shopping & Retail"),
    # Entertainment & Recreation
    ("NETFLIX", "Entertainment & Recreation"),
    ("HOTSTAR", "Entertainment & Recreation"),
    ("SPOTIFY", "Entertainment & Recreation"),
    ("BOOKMYSHOW", "Entertainment & Recreation"),
    ("YOUTUBE PREMIUM", "Entertainment & Recreation"),
    ("PVR INOX", "Entertainment & Recreation"),
    # Healthcare & Medical
    ("APOLLO PHARMACY", "Healthcare & Medical"),
    ("APOLLO HOSPITAL", "Healthcare & Medical"),
    ("MEDPLUS", "Healthcare & Medical"),
    ("PHARMEASY", "Healthcare & Medical"),
    ("NETMEDS", "Healthcare & Medical"),
    ("PRACTO", "Healthcare & Medical"),
    ("LAL PATHLAB", "Healthcare & Medical"),
    ("THYROCARE", "Healthcare & Medical"),
    ("1MG", "Healthcare & Medical"),
    # Utilities & Services
    ("BESCOM", "Utilities & Services"),
    ("TATA POWER", "Utilities & Services"),
    ("ADANI ELECTRICITY", "Utilities & Services"),
    ("MSEDCL", "Utilities & Services"),
    ("TANGEDCO", "Utilities & Services"),
    ("BSES", "Utilities & Services"),
    ("AIRTEL", "Utilities & Services"),
    ("JIO FIBER", "Utilities & Services"),
    ("JIO RECHARGE", "Utilities & Services"),
    ("ACT FIBERNET", "Utilities & Services"),
    # Financial Services
    ("HOMELN", "Financial Services"),
    ("HOME LOAN", "Financial Services"),
    ("ZERODHA", "Financial Services"),
    ("GROWW", "Financial Services"),
    ("UPSTOX", "Financial Services"),
    ("ANGEL ONE", "Financial Services"),
    ("BAJAJ FINSERV", "Financial Services"),
    ("LIC OF INDIA", "Financial Services"),
    ("HDFC LIFE", "Financial Services"),
    ("POLICYBAZAAR", "Financial Services"),
    # Housing & Rent
    ("NOBROKER", "Housing & Rent"),
    ("MYGATE", "Housing & Rent"),
    ("CRED RENT", "Housing & Rent"),
)

_INCOME_CREDIT_KEYWORDS = ("SALARY", "SAL ", "PAYROLL", "DIVIDEND", "STIPEND", "ITR REFUND")


def _get_model() -> Any:
    """Lazy-load the compressed scikit-learn pipeline once into memory."""
    global _MODEL_CACHE
    if _MODEL_CACHE is None:
        if not _ARTIFACT_PATH.exists():
            raise FileNotFoundError(
                f"Categorizer model artifact not found at {_ARTIFACT_PATH}. "
                "Run `python ml_training/train_categorizer.py` first."
            )
        _MODEL_CACHE = joblib.load(_ARTIFACT_PATH)
    return _MODEL_CACHE


def _match_user_rules(merchant_norm: str, user_rules: dict[str, str]) -> str | None:
    """Check user_rules with case-insensitive exact then substring match."""
    if not user_rules:
        return None
    norm_upper = merchant_norm.upper()
    # Exact match first
    for pattern, category in user_rules.items():
        if pattern and pattern.strip().upper() == norm_upper:
            return category
    # Substring match fallback
    for pattern, category in user_rules.items():
        p = pattern.strip().upper() if pattern else ""
        if p and (p in norm_upper or norm_upper in p):
            return category
    return None


def _match_curated_rules(merchant_norm: str, narration_upper: str, txn_type: str | None) -> str | None:
    """Check curated Indian merchant dictionary and CREDIT income heuristic."""
    is_credit = (txn_type or "").strip().upper() in {"CREDIT", "CR", "INCOME"}
    if is_credit:
        combined = f"{merchant_norm} {narration_upper}"
        if any(kw in combined for kw in _INCOME_CREDIT_KEYWORDS):
            return "Income"

    haystack = f"{merchant_norm} {narration_upper}"
    for keyword, category in _CURATED_MERCHANT_RULES:
        if keyword in haystack:
            return category
    return None


def categorize_transaction(
    merchant_raw: str,
    narration: str,
    amount: float,
    txn_type: str,
    user_rules: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Categorize a single Indian bank/UPI transaction using the 3-tier hybrid engine.

    Returns:
        {
            "merchant_normalized": str,
            "category": str,
            "confidence": float,
            "source": "rule" | "tfidf",
            "needs_review": bool,
        }
    """
    raw_source = merchant_raw or narration or ""
    merchant_norm = normalize_merchant(raw_source)
    narration_upper = (narration or "").upper()

    # Tier 1a: User-defined rules (highest priority)
    if user_rules:
        user_cat = _match_user_rules(merchant_norm, user_rules)
        if user_cat:
            return {
                "merchant_normalized": merchant_norm,
                "category": user_cat,
                "confidence": 1.0,
                "source": "rule",
                "needs_review": False,
            }

    # Tier 1b: Curated high-precision Indian merchant rules
    curated_cat = _match_curated_rules(merchant_norm, narration_upper, txn_type)
    if curated_cat:
        return {
            "merchant_normalized": merchant_norm,
            "category": curated_cat,
            "confidence": 1.0,
            "source": "rule",
            "needs_review": False,
        }

    # Tier 2: TF-IDF + LogisticRegression classifier
    model_input = build_model_input(
        f"{merchant_raw or ''} {narration or ''}".strip(),
        amount=amount,
        txn_type=txn_type,
    )
    model = _get_model()
    proba = model.predict_proba([model_input])[0]
    best_idx = int(proba.argmax())
    category = str(model.classes_[best_idx])
    confidence = round(float(proba[best_idx]), 3)

    # Tier 3: Review gate
    return {
        "merchant_normalized": merchant_norm,
        "category": category,
        "confidence": confidence,
        "source": "tfidf",
        "needs_review": confidence < _REVIEW_THRESHOLD,
    }
