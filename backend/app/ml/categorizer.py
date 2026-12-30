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
    include_subcategory: bool = False,
    existing_subcategories: list[str] | None = None,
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
        When `include_subcategory=True`, also includes:
        {
            "subcategory": str,
            "subcategory_confidence": float,
            "subcategory_source": str,
        }
    """
    raw_source = merchant_raw or narration or ""
    merchant_norm = normalize_merchant(raw_source)
    narration_upper = (narration or "").upper()

    result: dict[str, Any] | None = None

    # Tier 1a: User-defined rules (highest priority)
    if user_rules:
        user_cat = _match_user_rules(merchant_norm, user_rules)
        if user_cat:
            result = {
                "merchant_normalized": merchant_norm,
                "category": user_cat,
                "confidence": 1.0,
                "source": "rule",
                "needs_review": False,
            }

    # Tier 1b: Curated high-precision Indian merchant rules
    if result is None:
        curated_cat = _match_curated_rules(merchant_norm, narration_upper, txn_type)
        if curated_cat:
            result = {
                "merchant_normalized": merchant_norm,
                "category": curated_cat,
                "confidence": 1.0,
                "source": "rule",
                "needs_review": False,
            }

    # Tier 2: TF-IDF + LogisticRegression classifier
    if result is None:
        model_input = build_model_input(
            f"{merchant_norm} {narration or ''}".strip(),
            amount=amount,
            txn_type=txn_type,
        )
        model = _get_model()
        proba = model.predict_proba([model_input])[0]
        best_idx = int(proba.argmax())
        category = str(model.classes_[best_idx])
        confidence = round(float(proba[best_idx]), 3)

        # Sanity guard: a CREDIT deposit should never be labeled as an expense utility/rent/EMI
        is_credit = (txn_type or "").strip().upper() in {"CREDIT", "CR", "INCOME"}
        if is_credit and category in {
            "Utilities & Services",
            "Housing & Rent",
            "Food & Dining",
            "Transportation",
            "Entertainment & Recreation",
            "Healthcare & Medical",
        }:
            category = "Income" if any(k in narration_upper for k in ("SAL", "PAYROLL", "REFUND", "DIVIDEND", "INTEREST", "CASHBACK")) else "Transfers & Others"
            confidence = min(confidence, 0.65)

        # Tier 3: Review gate
        result = {
            "merchant_normalized": merchant_norm,
            "category": category,
            "confidence": confidence,
            "source": "tfidf",
            "needs_review": confidence < _REVIEW_THRESHOLD,
        }

    if include_subcategory:
        from app.ml.subcategorizer import infer_subcategory

        sub = infer_subcategory(
            parent_category=result["category"],
            merchant_normalized=result["merchant_normalized"],
            amount=amount,
            txn_type=txn_type,
            existing_subcategories=existing_subcategories,
        )
        result.update(sub)

    return result


def categorize_transactions_batch(
    rows: list[dict[str, Any]],
    user_rules: dict[str, str] | None = None,
    existing_by_parent: dict[str, list[str]] | None = None,
    include_subcategory: bool = True,
) -> list[dict[str, Any]]:
    """Run Tier 1 + Tier 2 locally on all rows, then batch-infer AI sub-categories once."""
    if not rows:
        return []

    results: list[dict[str, Any]] = []
    subcat_inputs: list[dict[str, Any]] = []

    for row in rows:
        m_raw = str(row.get("merchant_raw") or "")
        narration = str(row.get("narration") or row.get("narration_scrubbed") or "")
        amount = float(row.get("amount") or 0.0)
        txn_type = str(row.get("txn_type") or "DEBIT")

        base = categorize_transaction(
            merchant_raw=m_raw,
            narration=narration,
            amount=amount,
            txn_type=txn_type,
            user_rules=user_rules,
            include_subcategory=False,
        )
        results.append(base)
        if include_subcategory:
            subcat_inputs.append(
                {
                    "parent_category": base["category"],
                    "merchant_normalized": base["merchant_normalized"],
                    "amount": amount,
                    "txn_type": txn_type,
                }
            )

    if include_subcategory and subcat_inputs:
        from app.ml.subcategorizer import infer_subcategories_batch

        sub_results = infer_subcategories_batch(
            items=subcat_inputs,
            existing_by_parent=existing_by_parent,
        )
        for base, sub in zip(results, sub_results):
            base.update(sub)

    return results
