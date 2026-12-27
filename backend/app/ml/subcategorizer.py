"""Open-vocabulary AI Sub-Categorizer running after local 10-class Model 1.

Design guarantees:
    - ZERO raw PII sent to Gemini: only (parent_category, merchant_normalized,
      amount_bucket, txn_type) are ever serialized into the LLM prompt.
    - Reuse-or-Invent system prompt prevents chart tag fragmentation.
    - In-memory cache keyed by (parent_category, merchant_normalized, amount_bucket,
      txn_type) ensures repeat merchants never hit the LLM twice.
    - Local zero-LLM fast paths for P2P transfers, ATM withdrawals, and salaries.
    - Graceful fallback to ("General", 0.0) when GEMINI_API_KEY is missing,
      ENABLE_AI_SUBCATEGORY is false, or any API error/timeout occurs.
"""

from __future__ import annotations

import json
import math
import os
import re
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from pydantic import BaseModel, Field

_ENV_PATH = Path(__file__).resolve().parents[2] / ".env"
if not os.getenv("GEMINI_API_KEY") and _ENV_PATH.exists():
    load_dotenv(_ENV_PATH)

_DEFAULT_MODEL = "gemini-3.5-flash-lite"
_MAX_CHUNK_SIZE = 40
_MAX_SUBCAT_LEN = 40
_FALLBACK_LABEL = "General"

_SYSTEM_PROMPT = (
    "You are an Indian personal finance sub-categorizer. Each item is already "
    "classified into a `parent_category`. Assign the most specific, clean 2-to-4 "
    "word Title Case `subcategory` (e.g., 'Food Delivery', 'Cafes & Coffee', "
    "'Street Food & Chai', 'Turf & Sports Booking', 'EV Charging', 'Salon & Grooming', "
    "'Pharmacy & Medicine', 'Home Loan EMI'). FIRST check `existing_subcategories` "
    "for that parent and REUSE an existing label if it is a close semantic match so "
    "charts do not fragment. ONLY invent a new concise sub-category when nothing "
    "existing fits cleanly. Never echo merchant names or raw numbers as the sub-category."
)

# Disk-backed persistent cache so learned merchant sub-categories survive restarts
_CACHE_FILE = Path(__file__).resolve().parent / "artifacts" / "subcat_cache.json"
_SUBCAT_CACHE: dict[tuple[str, str, str, str], tuple[str, float]] = {}


def _load_disk_cache() -> None:
    if not _CACHE_FILE.exists():
        return
    try:
        raw = json.loads(_CACHE_FILE.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            for k, v in raw.items():
                parts = str(k).split("||")
                if len(parts) == 4 and isinstance(v, list) and len(v) == 2:
                    _SUBCAT_CACHE[(parts[0], parts[1], parts[2], parts[3])] = (
                        str(v[0]),
                        float(v[1]),
                    )
    except Exception:
        pass


def _save_disk_cache() -> None:
    try:
        _CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        serializable = {
            "||".join(k): [v[0], v[1]] for k, v in _SUBCAT_CACHE.items()
        }
        tmp_path = _CACHE_FILE.with_suffix(".tmp")
        tmp_path.write_text(
            json.dumps(serializable, ensure_ascii=False, indent=0),
            encoding="utf-8",
        )
        tmp_path.replace(_CACHE_FILE)
    except Exception:
        pass


_load_disk_cache()

_MULTI_SPACE_RE = re.compile(r"\s+")
_SAL_WORD_RE = re.compile(r"\b(?:SALARY|SAL|PAYROLL)\b", re.IGNORECASE)


class SubcatItem(BaseModel):
    key: str = Field(description="Exact item key echoed from input.")
    subcategory: str = Field(description="2-to-4 word Title Case sub-category.")
    confidence: float = Field(ge=0.0, le=1.0, description="Confidence score in [0, 1].")


class SubcatBatchResponse(BaseModel):
    items: list[SubcatItem] = Field(default_factory=list)


def _amount_bucket_label(amount: Any) -> str:
    try:
        value = float(amount)
    except (TypeError, ValueError):
        return "UNKNOWN"
    if not math.isfinite(value) or value <= 0:
        return "UNKNOWN"
    if value < 250:
        return "MICRO"
    if value < 1500:
        return "SMALL"
    if value < 10000:
        return "MED"
    if value <= 50000:
        return "LARGE"
    return "XL"


def _normalize_txn_type(txn_type: Any) -> str:
    raw = str(txn_type or "").strip().upper()
    if raw in {"CREDIT", "CR", "INCOME"}:
        return "CREDIT"
    return "DEBIT"


def _clean_label(raw: str | None) -> str:
    if not raw:
        return _FALLBACK_LABEL
    cleaned = _MULTI_SPACE_RE.sub(" ", str(raw).strip())
    if not cleaned:
        return _FALLBACK_LABEL
    # Enforce Title Case while preserving short uppercase acronyms like UPI/EMI/EV/ATM
    words = []
    for w in cleaned.split():
        if w.upper() in {"UPI", "EMI", "EV", "ATM", "GST", "SIP", "NPS", "PPF", "OTT", "DTH"}:
            words.append(w.upper())
        elif w == "&":
            words.append("&")
        else:
            words.append(w.capitalize())
    label = " ".join(words).strip()
    if len(label) > _MAX_SUBCAT_LEN:
        label = label[:_MAX_SUBCAT_LEN].rstrip(" &-,")
    return label or _FALLBACK_LABEL


def _local_fast_path(
    parent_category: str,
    merchant_normalized: str,
) -> tuple[str, float] | None:
    m_upper = (merchant_normalized or "").upper()
    if "P2P_TRANSFER" in m_upper:
        return ("Peer-to-Peer UPI", 1.0)
    if "ATM" in m_upper or "CASH WDL" in m_upper:
        return ("ATM Cash Withdrawal", 1.0)
    if parent_category == "Income" and _SAL_WORD_RE.search(m_upper):
        return ("Salary & Payroll", 1.0)
    return None


def _is_enabled() -> bool:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return False
    flag = os.getenv("ENABLE_AI_SUBCATEGORY", "true").strip().lower()
    return flag not in {"0", "false", "no", "off"}


def _build_client() -> Any:
    from google import genai

    return genai.Client(api_key=os.getenv("GEMINI_API_KEY", "").strip())


def _call_gemini_chunk(
    chunk: list[tuple[str, str, str, str]],
    existing_by_parent: dict[str, list[str]] | None,
) -> dict[str, tuple[str, float]]:
    """Call Gemini once for up to 40 unique sanitized merchant keys."""
    from google.genai import types

    key_map: dict[str, tuple[str, str, str, str]] = {}
    payload_items: list[dict[str, str]] = []
    relevant_parents: set[str] = set()

    for idx, cache_key in enumerate(chunk):
        parent_cat, merchant_norm, amt_bucket, ttype = cache_key
        req_key = f"k{idx}"
        key_map[req_key] = cache_key
        relevant_parents.add(parent_cat)
        # STRICT PII SAFETY: ONLY send sanitized keys, never raw narration/VPA/UTR/account/amount
        payload_items.append(
            {
                "key": req_key,
                "parent_category": parent_cat,
                "merchant_normalized": merchant_norm,
                "amount_bucket": amt_bucket,
                "txn_type": ttype,
            }
        )

    existing_filtered: dict[str, list[str]] = {}
    if existing_by_parent:
        for parent in sorted(relevant_parents):
            labels = existing_by_parent.get(parent)
            if labels:
                existing_filtered[parent] = [str(x).strip() for x in labels if str(x).strip()]

    user_payload = {
        "existing_subcategories": existing_filtered,
        "items": payload_items,
    }

    client = _build_client()
    model_name = os.getenv("GEMINI_SUBCAT_MODEL", _DEFAULT_MODEL).strip() or _DEFAULT_MODEL
    response = client.models.generate_content(
        model=model_name,
        contents=json.dumps(user_payload, ensure_ascii=False),
        config=types.GenerateContentConfig(
            system_instruction=_SYSTEM_PROMPT,
            response_mime_type="application/json",
            response_schema=SubcatBatchResponse,
            temperature=0.1,
        ),
    )

    parsed_items: list[SubcatItem] = []
    parsed_obj = getattr(response, "parsed", None)
    if isinstance(parsed_obj, SubcatBatchResponse):
        parsed_items = parsed_obj.items
    elif getattr(response, "text", None):
        raw_data = json.loads(response.text)
        parsed_items = SubcatBatchResponse.model_validate(raw_data).items

    results: dict[str, tuple[str, float]] = {}
    for item in parsed_items:
        if item.key in key_map:
            conf = float(item.confidence) if math.isfinite(float(item.confidence)) else 0.0
            conf = round(max(0.0, min(1.0, conf)), 3)
            results[item.key] = (_clean_label(item.subcategory), conf)

    # Map back to cache_key strings via key_map
    resolved: dict[str, tuple[str, float]] = {}
    for req_key, cache_key in key_map.items():
        if req_key in results:
            resolved[req_key] = results[req_key]
    return resolved


def infer_subcategories_batch(
    items: list[dict[str, Any]],
    existing_by_parent: dict[str, list[str]] | None = None,
) -> list[dict[str, Any]]:
    """Batch-infer open-vocabulary sub-categories aligned with input order.

    Each input dict should contain:
        {parent_category, merchant_normalized, amount, txn_type}

    Returns a list of dicts:
        [{subcategory, subcategory_confidence, subcategory_source}]
    """
    if not items:
        return []

    outputs: list[dict[str, Any] | None] = [None] * len(items)
    uncached_keys: list[tuple[str, str, str, str]] = []
    seen_uncached: set[tuple[str, str, str, str]] = set()
    item_keys: list[tuple[str, str, str, str]] = []

    for idx, item in enumerate(items):
        parent_cat = str(item.get("parent_category") or "Transfers & Others").strip()
        merchant_norm = str(item.get("merchant_normalized") or "UNKNOWN").strip().upper()
        amt_bucket = _amount_bucket_label(item.get("amount"))
        ttype = _normalize_txn_type(item.get("txn_type"))
        cache_key = (parent_cat, merchant_norm, amt_bucket, ttype)
        item_keys.append(cache_key)

        # 1. Local zero-LLM fast path
        fast = _local_fast_path(parent_cat, merchant_norm)
        if fast is not None:
            outputs[idx] = {
                "subcategory": fast[0],
                "subcategory_confidence": fast[1],
                "subcategory_source": "rule",
            }
            continue

        # 2. In-memory cache hit
        cached = _SUBCAT_CACHE.get(cache_key)
        if cached is not None:
            outputs[idx] = {
                "subcategory": cached[0],
                "subcategory_confidence": cached[1],
                "subcategory_source": "cache",
            }
            continue

        if cache_key not in seen_uncached:
            seen_uncached.add(cache_key)
            uncached_keys.append(cache_key)

    # 3. Call Gemini in chunks of up to 40 unique uncached keys
    fresh_results: dict[tuple[str, str, str, str], tuple[str, float]] = {}
    if uncached_keys and _is_enabled():
        for start in range(0, len(uncached_keys), _MAX_CHUNK_SIZE):
            chunk = uncached_keys[start : start + _MAX_CHUNK_SIZE]
            try:
                resolved = _call_gemini_chunk(chunk, existing_by_parent)
                for req_idx, cache_key in enumerate(chunk):
                    req_key = f"k{req_idx}"
                    if req_key in resolved:
                        val = resolved[req_key]
                        _SUBCAT_CACHE[cache_key] = val
                        fresh_results[cache_key] = val
                if fresh_results:
                    _save_disk_cache()
            except Exception:
                # Graceful fallback on timeout / API error / malformed JSON
                continue

    # 4. Fill remaining outputs
    for idx, out in enumerate(outputs):
        if out is not None:
            continue
        cache_key = item_keys[idx]
        fresh = fresh_results.get(cache_key)
        if fresh is not None:
            outputs[idx] = {
                "subcategory": fresh[0],
                "subcategory_confidence": fresh[1],
                "subcategory_source": "gemini",
            }
        else:
            outputs[idx] = {
                "subcategory": _FALLBACK_LABEL,
                "subcategory_confidence": 0.0,
                "subcategory_source": "fallback",
            }

    return [o for o in outputs if o is not None]


def infer_subcategory(
    parent_category: str,
    merchant_normalized: str,
    amount: float,
    txn_type: str,
    existing_subcategories: list[str] | None = None,
) -> dict[str, Any]:
    """Single-item wrapper around `infer_subcategories_batch`."""
    existing_map = (
        {parent_category: existing_subcategories}
        if existing_subcategories
        else None
    )
    return infer_subcategories_batch(
        items=[
            {
                "parent_category": parent_category,
                "merchant_normalized": merchant_normalized,
                "amount": amount,
                "txn_type": txn_type,
            }
        ],
        existing_by_parent=existing_map,
    )[0]
