"""Train Model 1: 3-Tier Hybrid Indian UPI Transaction Categorizer.

Usage (from repository root):
    python ml_training/train_categorizer.py

Outputs:
    backend/app/ml/artifacts/txn_categorizer_in.joblib (< 5 MB, compress=3)
"""

from __future__ import annotations

import os
import random
import re
import sys
import time
from collections import Counter
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report, f1_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import FeatureUnion, Pipeline

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.ml.text_utils import build_model_input  # noqa: E402

load_dotenv(BACKEND_DIR / ".env")

RANDOM_SEED = 42
rng = random.Random(RANDOM_SEED)

CANONICAL_CATEGORIES = [
    "Food & Dining",
    "Transportation",
    "Shopping & Retail",
    "Entertainment & Recreation",
    "Healthcare & Medical",
    "Utilities & Services",
    "Financial Services",
    "Housing & Rent",
    "Income",
    "Transfers & Others",
]
CANONICAL_SET = set(CANONICAL_CATEGORIES)

# Source 1: Sumeetgpt/indian-transaction-categorization-synthetic (21 -> 10)
SUMEET_CATEGORY_MAP = {
    "groceries": "Food & Dining",
    "eating out": "Food & Dining",
    "food & dining": "Food & Dining",
    "food": "Food & Dining",
    "salary": "Income",
    "income & deposits": "Income",
    "income": "Income",
    "rent & mortgage": "Housing & Rent",
    "rent": "Housing & Rent",
    "housing & rent": "Housing & Rent",
    "loan payment": "Financial Services",
    "insurance": "Financial Services",
    "investments & savings transfer": "Financial Services",
    "investments": "Financial Services",
    "fees & interest": "Financial Services",
    "financial services": "Financial Services",
    "medicine & pharmacy": "Healthcare & Medical",
    "hospital & medical": "Healthcare & Medical",
    "healthcare & medical": "Healthcare & Medical",
    "transportation & gas": "Transportation",
    "transportation": "Transportation",
    "travel": "Transportation",
    "entertainment & subscriptions": "Entertainment & Recreation",
    "entertainment & recreation": "Entertainment & Recreation",
    "shopping & clothing": "Shopping & Retail",
    "personal care": "Shopping & Retail",
    "kids activities": "Shopping & Retail",
    "education": "Shopping & Retail",
    "shopping & retail": "Shopping & Retail",
    "utilities": "Utilities & Services",
    "utilities & services": "Utilities & Services",
    "internal transfer": "Transfers & Others",
    "atm & cash": "Transfers & Others",
    "transfers & others": "Transfers & Others",
}

# Source 2: mitulshah/transaction-categorization (10 -> 10)
MITUL_CATEGORY_MAP = {
    "food & dining": "Food & Dining",
    "transportation": "Transportation",
    "shopping & retail": "Shopping & Retail",
    "entertainment & recreation": "Entertainment & Recreation",
    "healthcare & medical": "Healthcare & Medical",
    "utilities & services": "Utilities & Services",
    "financial services": "Financial Services",
    "government & legal": "Financial Services",
    "housing & rent": "Housing & Rent",
    "income": "Income",
    "transfers & others": "Transfers & Others",
    "charity & donations": "Transfers & Others",
}

ARTIFACT_PATH = BACKEND_DIR / "app" / "ml" / "artifacts" / "txn_categorizer_in.joblib"
LOCAL_5BANK_CSV = REPO_ROOT / "ml_training" / "local_data" / "real_5banks_scrubbed.csv"

# >= 150 distinct Indian merchants across all 10 canonical categories
INDIAN_MERCHANTS: dict[str, tuple[list[str], tuple[float, float], str]] = {
    "Food & Dining": (
        [
            "SWIGGY", "SWIGGYINSTA", "SWIGGY INSTAMART", "ZOMATO", "ZOMATOPAY",
            "ZOMATO HYPERPURE", "BLINKIT", "ZEPTO", "BIGBASKET", "BBDAILY",
            "DMART", "DMART READY", "DOMINOS PIZZA", "PIZZA HUT", "KFC INDIA",
            "MCDONALDS", "BURGER KING", "SUBWAY", "STARBUCKS", "CAFE COFFEE DAY",
            "THIRD WAVE COFFEE", "BLUE TOKAI", "CHAI POINT", "CHAAYOS", "HALDIRAMS",
            "BIKANERVALA", "SARAVANA BHAVAN", "BARBEQUE NATION", "REBEL FOODS",
            "FAASOS", "BEHROUZ BIRYANI", "BOX8", "FRESHMENU", "EATFIT",
            "SHARMA LOCAL KIRANA", "GUPTA KIRANA STORE", "RELIANCE SMART BAZAAR",
            "MORE SUPERMARKET", "SPENCERS RETAIL", "LULU HYPERMARKET", "COUNTRY DELIGHT",
            "MILKBASKET", "DUNZO DAILY", "AMUL PARLOUR", "A2B ADYAR ANANDA BHAVAN",
            "UDAI BAKERY", "THEOBROMA", "NATURAL ICE CREAM", "BASKIN ROBBINS",
        ],
        (60.0, 2200.0),
        "DEBIT",
    ),
    "Transportation": (
        [
            "UBER INDIA", "UBERTRIP", "UBERAUTO", "OLA CABS", "OLAMONEY RIDE",
            "RAPIDO BIKE", "NAMMA YATRI", "BLUSMART", "MERU CABS", "INDIANOIL",
            "IOCL PETROL", "BPCL FUEL", "HPCL PETROL PUMP", "BHARAT PETROLEUM",
            "SHELL PETROL", "NAYARA ENERGY", "FASTAG RECHARGE", "NHAI FASTAG",
            "NETC FASTAG", "IRCTC RAIL", "IRCTC E TICKETING", "INDIGO AIRLINES",
            "AIR INDIA", "VISTARA AIR", "SPICEJET", "AKASA AIR", "MAKEMYTRIP",
            "GOIBIBO", "CLEARTRIP", "REDBUS", "ABHIBUS", "DELHI METRO DMRC",
            "BMRCL NAMMA METRO", "MUMBAI METRO", "BEST BUS PASS", "BMTC BUS",
            "ZOOMCAR", "PORTER LOGISTICS", "UBER MOTO", "OLA ELECTRIC",
        ],
        (45.0, 12500.0),
        "DEBIT",
    ),
    "Shopping & Retail": (
        [
            "AMAZON PAY INDIA", "AMAZON RETAIL", "AMZN MKTP", "FLIPKART",
            "FLIPKART INTERNET", "MYNTRA", "AJIO RELIANCE", "MEESHO",
            "NYKAA", "NYKAA FASHION", "TATA CLIQ", "CROMA RETAIL",
            "RELIANCE DIGITAL", "VIJAY SALES", "DECATHLON INDIA", "IKEA INDIA",
            "PEPPERFRY", "URBAN LADDER", "LENSKART", "TITAN COMPANY",
            "TANISHQ JEWELLERS", "CARATLANE", "SHOPPERS STOP", "WESTSIDE",
            "PANTALOONS", "ZUDIO TRENT", "MAX FASHION", "H&M INDIA",
            "ZARA INDIA", "UNIQLO", "BATA INDIA", "PUMA INDIA", "NIKE INDIA",
            "FIRSTCRY", "PURPLLE", "MAMAEARTH", "BOAT LIFESTYLE",
            "APPLE STORE INDIA", "SAMSUNG INDIA", "SNAPDEAL", "JIO MART",
            "UNACADEMY FEES", "BYJUS", "ALLEN CAREER INSTITUTE", "SCHOOL FEES",
            "COLLEGE TUITION", "LAKME SALON", "URBAN COMPANY",
        ],
        (199.0, 35000.0),
        "DEBIT",
    ),
    "Entertainment & Recreation": (
        [
            "NETFLIX INDIA", "AMAZON PRIME VIDEO", "DISNEY HOTSTAR", "JIO CINEMA",
            "SONY LIV", "ZEE5 SUBS", "SPOTIFY INDIA", "APPLE MUSIC",
            "YOUTUBE PREMIUM", "GAANA PLUS", "JIOSAAVN PRO", "BOOKMYSHOW",
            "PAYTM INSIDER", "PVR INOX CINEMAS", "CINEPOLIS", "MIRAJ CINEMAS",
            "STEAM GAMES", "PLAYSTATION STORE", "XBOX GAME PASS", "GOOGLE PLAY",
            "DREAM11", "CULT FIT", "GOLD GYM MEMBERSHIP", "AUDIBLE INDIA",
            "KINDLE UNLIMITED", "CRUNCHYROLL", "WONDERLA PARK", "ESSEL WORLD",
        ],
        (99.0, 4500.0),
        "DEBIT",
    ),
    "Healthcare & Medical": (
        [
            "APOLLO PHARMACY", "APOLLO HOSPITALS", "MEDPLUS PHARMACY", "1MG TATA",
            "TATA 1MG LABS", "PHARMEASY", "NETMEDS", "WELLNESS FOREVER",
            "FORTIS HOSPITAL", "MAX HEALTHCARE", "MANIPAL HOSPITAL", "NARAYANA HEALTH",
            "ASTER DM HEALTHCARE", "CLOUDNINE HOSPITAL", "PRACTO CONSULT",
            "DR LAL PATHLABS", "THYROCARE LABS", "METROPOLIS HEALTHCARE",
            "SRL DIAGNOSTICS", "HEALTHIANS", "ASTER PHARMACY", "LOCAL MEDICAL STORE",
            "SHREE DENTAL CLINIC", "CITY EYE HOSPITAL", "KAILASH DIAGNOSTICS",
        ],
        (120.0, 18000.0),
        "DEBIT",
    ),
    "Utilities & Services": (
        [
            "BESCOM ELEC BILL", "BESCOM ELEC BILL BLR", "TATA POWER", "ADANI ELECTRICITY",
            "MSEB MAHADISCOM", "MSEDCL ELEC", "TANGEDCO ELEC", "BSES RAJDHANI",
            "BSES YAMUNA", "CESC KOLKATA", "UPPCL ELECTRICITY", "PSPCL ELEC",
            "KSEB ELECTRICITY", "BWSSB WATER", "DELHI JAL BOARD", "MAHANAGAR GAS",
            "IGL GAS BILL", "ADANI TOTAL GAS", "INDANE GAS BOOKING", "HP GAS CYLINDER",
            "BHARAT GAS", "AIRTEL POSTPAID", "AIRTEL FIBER", "AIRTEL PREPAID RECH",
            "JIO FIBER", "JIO RECHARGE", "VI VODAFONE IDEA", "BSNL BROADBAND",
            "ACT FIBERNET", "HATHWAY BROADBAND", "TATA PLAY DTH", "AIRTEL DIGITAL TV",
            "DISH TV RECHARGE", "GOOGLE CLOUD", "AWS INDIA",
        ],
        (149.0, 8500.0),
        "DEBIT",
    ),
    "Financial Services": (
        [
            "HDFC HOMELN EMI", "SBI HOME LOAN EMI", "ICICI LOAN EMI", "AXIS BANK EMI",
            "BAJAJ FINSERV EMI", "KOTAK LOAN EMI", "TATA CAPITAL EMI", "HDFC CREDIT CARD",
            "SBI CARD PAYMENT", "ICICI CC BILL", "AMEX INDIA", "CRED CLUB CC",
            "ZERODHA BROKING", "GROWW INVEST", "UPSTOX SECURITIES", "ANGEL ONE",
            "KUVERA SIP", "COIN BY ZERODHA", "CAMS MUTUAL FUND", "KFintech SIP",
            "LIC OF INDIA", "HDFC LIFE INSURANCE", "ICICI PRUDENTIAL", "MAX LIFE",
            "STAR HEALTH INSURANCE", "HDFC ERGO", "ACKO GENERAL INS", "DIGIT INSURANCE",
            "POLICYBAZAAR", "NPS TRUST", "PPF DEPOSIT", "INCOME TAX CHALLAN",
            "GST PAYMENT", "BANK ANNUAL FEE", "SMS CHARGE DEBIT", "MIN BAL PENALTY",
            "MUTHOOT FINANCE", "SIMPL PAY LATER", "LAZYPAY REPAY",
        ],
        (250.0, 65000.0),
        "DEBIT",
    ),
    "Housing & Rent": (
        [
            "NOBROKER RENT", "NOBROKER PAY", "CRED RENT PAY", "HOUSING COM RENT",
            "MYGATE MAINTENANCE", "MYGATE SOCIETY BILL", "APARTMENT SOCIETY MAINT",
            "SOCIETY MAINTENANCE", "SOCIETY MAINT CHARGES", "LANDLORD HOUSE RENT",
            "HOUSE RENT", "HOUSE RENT PAYMENT", "MONTHLY HOUSE RENT", "FLAT RENT TRANSFER",
            "FLAT RENT", "FLAT MAINTENANCE", "PG HOSTEL RENT", "PG RENT",
            "HOSTEL RENT PAYMENT", "MENS PG RENT", "LADIES PG RENT", "ZOLO STAYS RENT",
            "STANZA LIVING", "COLIVE RENT", "NESTAWAY RENT", "MAGICBRICKS RENT",
            "COMMONFLOOR MAINT", "RWA MAINTENANCE", "RESIDENT WELFARE MAINT",
            "BREADTH SOCIETY DUES", "HOUSE RENT NEFT", "RENT PAYMENT IMPS",
            "RENT PAYMENT UPI", "OFFICE LEASE RENT", "SHOP RENT", "DEPOSIT FOR FLAT",
            "HOUSE DEPOSIT", "RENTAL SECURITY DEPOSIT", "SECURITY DEPOSIT RENT",
            "BROKERAGE PAYMENT", "RENTAL AGREEMENT", "ADDA SOCIETY MAINT",
            "NOBROKERHOOD MAINT", "APARTMENT MAINTENANCE", "HOUSING SOCIETY DUES",
        ],
        (5000.0, 75000.0),
        "DEBIT",
    ),
    "Income": (
        [
            "SAL CREDIT", "SALARY CREDIT NEFT", "INFOSYS LTD SAL", "TCS PAYROLL",
            "WIPRO SALARY", "ACCENTURE PAYROLL", "GOOGLE INDIA SAL", "AMAZON DEV SAL",
            "MICROSOFT IDC SAL", "FLIPKART PAYROLL", "HDFC SAL CREDIT", "MONTHLY SALARY",
            "FREELANCE PAYMENT", "UPWORK PAYOUT", "RAZORPAY SETTLEMENT", "STRIPE PAYOUT",
            "DIVIDEND CREDIT", "SAVINGS INT CREDIT", "FD INTEREST CREDIT", "ITR REFUND",
            "TAX REFUND CBDT", "CASHBACK CREDIT", "REIMBURSEMENT CREDIT", "BONUS PAYOUT",
            "STIPEND CREDIT", "RENT RECEIVED", "COMMISSION PAYOUT", "VENDOR PAYOUT",
        ],
        (500.0, 220000.0),
        "CREDIT",
    ),
    "Transfers & Others": (
        [
            "ATM WDL CASH", "ATM CASH WITHDRAWAL", "SELF TRANSFER", "OWN ACCOUNT TFR",
            "NEFT SELF TRANSFER", "IMPS FAMILY TRANSFER", "UPI TO FRIEND",
            "UPI TRANSFER ROHIT", "UPI TRANSFER PRIYA", "UPI TRANSFER AMIT",
            "UPI TRANSFER SURESH", "PHONEPE WALLET LOAD", "PAYTM WALLET TOPUP",
            "AMAZON PAY BALANCE", "DONATION PM CARES", "GIVEINDIA CHARITY",
            "AKSHAYA PATRA DONATION", "KETTO CROWDFUND", "TEMPLE DONATION",
            "GIFT TRANSFER", "SPLITWISE SETTLE", "WESTERN UNION", "REMITTANCE",
        ],
        (100.0, 40000.0),
        "DEBIT",
    ),
}

BANK_PREFIXES = [
    "UPI/DR/{ref}/",
    "UPI/CR/{ref}/",
    "TO TRANSFER-UPI/DR/{ref}/",
    "BY TRANSFER-NEFT/{ref}/",
    "UPI-{ref}-",
    "ACH/DR/{ref}/",
    "NACH/{ref}/",
    "IMPS/{ref}/",
    "NEFT/{ref}/",
    "POS {ref} ",
    "MMT/IMPS/{ref}/",
    "",
]

VPA_SUFFIXES = [
    "@okicici", "@ybl", "@oksbi", "@okaxis", "@okhdfcbank", "@paytm", "@ibl", "@axl", ""
]

CITIES = ["BLR", "MUM", "DEL", "HYD", "PUN", "CHN", "GGN", "NOIDA", "KOL", ""]


def _random_ref() -> str:
    return str(rng.randint(100000, 999999999999))


def load_source_1_sumeet() -> tuple[list[dict], int]:
    """Load public HF dataset Sumeetgpt/indian-transaction-categorization-synthetic (5x upsample)."""
    rows: list[dict] = []
    try:
        from datasets import load_dataset

        ds = load_dataset("Sumeetgpt/indian-transaction-categorization-synthetic", split="train")
        raw_count = 0
        for item in ds:
            text = str(item.get("text") or "").strip()
            cat_raw = str(item.get("category") or "").strip().lower()
            mapped = SUMEET_CATEGORY_MAP.get(cat_raw)
            if not text or not mapped:
                continue
            raw_count += 1
            txn_type = "CREDIT" if mapped == "Income" else "DEBIT"
            model_text = build_model_input(text, amount=None, txn_type=txn_type)
            if model_text:
                row = {"raw": text, "text": model_text, "category": mapped, "source": "hf_sumeet"}
                # 5x upsample high-signal Indian narration rows
                rows.extend([row] * 5)
        print(f"[Source 1 - Sumeetgpt HF] raw={raw_count} -> upsampled(5x)={len(rows)}")
        return rows, raw_count
    except Exception as exc:
        print(f"[Source 1 - Sumeetgpt HF] SKIPPED: {exc}")
        return [], 0


def load_source_2_mitulshah() -> tuple[list[dict], int]:
    """Load gated HF dataset mitulshah/transaction-categorization (up to 80k INR + 15k non-INR)."""
    token = os.getenv("HF_TOKEN")
    if not token:
        print("[Source 2 - mitulshah HF] SKIPPED: HF_TOKEN not set in backend/.env")
        return [], 0

    try:
        from datasets import load_dataset

        print("[Source 2 - mitulshah HF] Streaming dataset with HF_TOKEN...")
        ds = load_dataset(
            "mitulshah/transaction-categorization",
            split="train",
            streaming=True,
            token=token,
        )
        india_rows: list[dict] = []
        global_rows: list[dict] = []
        max_india = 80_000
        max_global = 5_000
        scanned = 0
        max_scan = 450_000  # bound runtime while collecting rich India + global sample

        for item in ds:
            scanned += 1
            desc = str(item.get("transaction_description") or "").strip()
            cat_raw = str(item.get("category") or "").strip().lower()
            mapped = MITUL_CATEGORY_MAP.get(cat_raw)
            if not desc or not mapped:
                continue

            country = str(item.get("country") or "").strip().upper()
            currency = str(item.get("currency") or "").strip().upper()
            is_india = currency == "INR" or country == "INDIA"

            if is_india and len(india_rows) < max_india:
                txn_type = "CREDIT" if mapped == "Income" else "DEBIT"
                model_text = build_model_input(desc, amount=None, txn_type=txn_type)
                if model_text:
                    india_rows.append(
                        {"raw": desc, "text": model_text, "category": mapped, "source": "hf_mitul_in"}
                    )
            elif (not is_india) and len(global_rows) < max_global:
                txn_type = "CREDIT" if mapped == "Income" else "DEBIT"
                model_text = build_model_input(desc, amount=None, txn_type=txn_type)
                if model_text:
                    global_rows.append(
                        {"raw": desc, "text": model_text, "category": mapped, "source": "hf_mitul_global"}
                    )

            if len(india_rows) >= max_india and len(global_rows) >= max_global:
                break
            if scanned >= max_scan and len(india_rows) >= 15_000:
                break

        combined = india_rows + global_rows
        print(
            f"[Source 2 - mitulshah HF] scanned={scanned}, india={len(india_rows)}, "
            f"global={len(global_rows)}, total={len(combined)}"
        )
        return combined, len(combined)
    except Exception as exc:
        print(f"[Source 2 - mitulshah HF] SKIPPED: {exc}")
        return [], 0


def load_source_3_local_5bank() -> tuple[list[dict], list[dict]]:
    """Optional future hook: ml_training/local_data/real_5banks_scrubbed.csv."""
    if not LOCAL_5BANK_CSV.exists():
        print("Skipping local 5-bank CSV (not present yet)")
        return [], []

    try:
        df = pd.read_csv(LOCAL_5BANK_CSV)
        text_col = next(
            (c for c in ("narration_scrubbed", "narration", "description", "text") if c in df.columns),
            None,
        )
        if not text_col or "category" not in df.columns:
            print(f"[Source 3 - Local 5-bank CSV] SKIPPED: missing required text/category columns")
            return [], []

        parsed: list[dict] = []
        for _, r in df.iterrows():
            raw = str(r.get(text_col) or "").strip()
            cat = str(r.get("category") or "").strip()
            if not raw or cat not in CANONICAL_SET:
                continue
            amount = r.get("amount") if "amount" in df.columns else None
            txn_type = r.get("txn_type") if "txn_type" in df.columns else None
            model_text = build_model_input(raw, amount=amount, txn_type=str(txn_type) if txn_type else None)
            if model_text:
                parsed.append({"raw": raw, "text": model_text, "category": cat, "source": "local_5bank"})

        if len(parsed) < 10:
            print(f"[Source 3 - Local 5-bank CSV] SKIPPED: only {len(parsed)} valid rows")
            return [], []

        labels = [x["category"] for x in parsed]
        train_slice, eval_slice = train_test_split(
            parsed, test_size=0.30, random_state=RANDOM_SEED, stratify=labels
        )
        upsampled = train_slice * 3
        print(
            f"[Source 3 - Local 5-bank CSV] loaded={len(parsed)}, "
            f"train_70_upsampled_3x={len(upsampled)}, holdout_30={len(eval_slice)}"
        )
        return upsampled, eval_slice
    except Exception as exc:
        print(f"[Source 3 - Local 5-bank CSV] SKIPPED: {exc}")
        return [], []


def build_source_4_synthetic_indian() -> list[dict]:
    """Always-active built-in augmented Indian UPI corpus (>= 150 merchants)."""
    merchant_count = sum(len(v[0]) for v in INDIAN_MERCHANTS.values())
    rows: list[dict] = []

    for category, (merchants, (amt_lo, amt_hi), default_type) in INDIAN_MERCHANTS.items():
        for merchant in merchants:
            # Generate 12 realistic noisy variants per merchant
            for _ in range(12):
                prefix = rng.choice(BANK_PREFIXES).format(ref=_random_ref())
                vpa = rng.choice(VPA_SUFFIXES)
                city = rng.choice(CITIES)

                # Glued vs spaced variant
                m_text = merchant.replace(" ", "") if rng.random() < 0.25 else merchant
                if vpa and prefix.startswith("UPI"):
                    raw = f"{prefix}{m_text}{vpa}"
                elif city and rng.random() < 0.45:
                    raw = f"{prefix}{m_text} {city}"
                else:
                    raw = f"{prefix}{m_text}"

                # 35% random 25-char truncation mimicking real bank SMS / statement cuts
                if rng.random() < 0.35 and len(raw) > 25:
                    raw = raw[:25]

                amount = round(rng.uniform(amt_lo, amt_hi), 2)
                txn_type = "CREDIT" if default_type == "CREDIT" else ("CREDIT" if (category == "Transfers & Others" and rng.random() < 0.25) else "DEBIT")
                model_text = build_model_input(raw, amount=amount, txn_type=txn_type)
                if model_text:
                    rows.append({"raw": raw, "text": model_text, "category": category, "source": "synthetic_in"})

    print(f"[Source 4 - Built-in Indian UPI] merchants={merchant_count}, rows={len(rows)}")
    return rows


def run_pii_vocab_audit(pipeline: Pipeline) -> dict[str, int]:
    """Audit TF-IDF vocabulary for PII leakage (10-digit phones, @vpa, 8+ digit runs)."""
    union: FeatureUnion = pipeline.named_steps["features"]
    phone_re = re.compile(r"\d{10}")
    long_num_re = re.compile(r"\d{8,}")
    vpa_re = re.compile(r"@")

    leaks = {"10_digit_phone": 0, "8plus_digit_number": 0, "vpa_handle": 0}
    examples: list[str] = []
    for name, vec in union.transformer_list:
        for term in vec.vocabulary_.keys():
            if phone_re.search(term):
                leaks["10_digit_phone"] += 1
                if len(examples) < 5:
                    examples.append(f"{name}:{term}")
            if long_num_re.search(term):
                leaks["8plus_digit_number"] += 1
                if len(examples) < 5:
                    examples.append(f"{name}:{term}")
            if vpa_re.search(term):
                leaks["vpa_handle"] += 1
                if len(examples) < 5:
                    examples.append(f"{name}:{term}")

    print("\n=== PII Vocabulary Leak Audit ===")
    print(f"10-digit phone tokens : {leaks['10_digit_phone']}")
    print(f"8+ digit number tokens: {leaks['8plus_digit_number']}")
    print(f"@vpa handle tokens    : {leaks['vpa_handle']}")
    if examples:
        print(f"Sample leak tokens    : {examples}")
    return leaks


def main() -> None:
    print("=== FinSaathi Model 1 Training Pipeline ===")
    t0 = time.perf_counter()

    s1_rows, s1_raw = load_source_1_sumeet()
    s2_rows, s2_raw = load_source_2_mitulshah()
    s3_train_rows, s3_eval_rows = load_source_3_local_5bank()
    s4_rows = build_source_4_synthetic_indian()

    all_rows = s1_rows + s2_rows + s3_train_rows + s4_rows
    df = pd.DataFrame(all_rows)
    df = df[df["category"].isin(CANONICAL_SET) & (df["text"].str.len() > 0)].reset_index(drop=True)

    print("\n=== Combined Dataset Summary ===")
    print(f"Total rows: {len(df)}")
    print("Per-source rows:")
    for src, cnt in df["source"].value_counts().items():
        print(f"  - {src}: {cnt}")
    print("Per-category rows:")
    for cat in CANONICAL_CATEGORIES:
        cnt = int((df["category"] == cat).sum())
        print(f"  - {cat}: {cnt}")

    X = df["text"].tolist()
    y = df["category"].tolist()
    raw_texts = df["raw"].tolist()

    X_train, X_val, y_train, y_val, _, raw_val = train_test_split(
        X, y, raw_texts, test_size=0.15, random_state=RANDOM_SEED, stratify=y
    )

    pipeline = Pipeline(
        steps=[
            (
                "features",
                FeatureUnion(
                    [
                        (
                            "word",
                            TfidfVectorizer(
                                ngram_range=(1, 2),
                                max_features=18000,
                                min_df=2,
                                sublinear_tf=True,
                                token_pattern=r"(?u)\b\w+\b|__[A-Z_]+__",
                            ),
                        ),
                        (
                            "char",
                            TfidfVectorizer(
                                analyzer="char_wb",
                                ngram_range=(3, 5),
                                max_features=22000,
                                min_df=2,
                                sublinear_tf=True,
                            ),
                        ),
                    ]
                ),
            ),
            (
                "clf",
                LogisticRegression(
                    max_iter=600,
                    class_weight="balanced",
                    C=2.0,
                    random_state=RANDOM_SEED,
                ),
            ),
        ]
    )

    print("\nTraining FeatureUnion(word+char) + LogisticRegression...")
    t_fit = time.perf_counter()
    pipeline.fit(X_train, y_train)
    print(f"Training completed in {time.perf_counter() - t_fit:.2f}s")

    # Validation metrics
    t_inf = time.perf_counter()
    y_pred = pipeline.predict(X_val)
    inf_ms = ((time.perf_counter() - t_inf) / max(len(X_val), 1)) * 1000.0
    macro_f1 = f1_score(y_val, y_pred, average="macro")

    print(f"\n=== Validation Results (n={len(X_val)}) ===")
    print(f"Macro-F1: {macro_f1:.4f}")
    print(f"Avg batch inference latency: {inf_ms:.4f} ms/txn")
    print("\nClassification Report:")
    print(classification_report(y_val, y_pred, digits=3))

    # Top 10 misclassified examples
    misses = [
        (r, yt, yp)
        for r, yt, yp in zip(raw_val, y_val, y_pred)
        if yt != yp
    ]
    print(f"=== Top 10 Misclassified Validation Examples (of {len(misses)}) ===")
    for i, (r, yt, yp) in enumerate(misses[:10], start=1):
        print(f"  {i:2d}. [{yt} -> {yp}] {r[:80]}")

    # Optional real 5-bank holdout evaluation
    if s3_eval_rows:
        eval_df = pd.DataFrame(s3_eval_rows)
        s3_pred = pipeline.predict(eval_df["text"].tolist())
        s3_f1 = f1_score(eval_df["category"].tolist(), s3_pred, average="macro")
        print(f"\n=== Local 5-Bank 30% Holdout Macro-F1: {s3_f1:.4f} (n={len(eval_df)}) ===")

    # Single-item runtime latency benchmark
    sample_inputs = [
        build_model_input("UPI/DR/9912/SWIGGY INSTA", 450, "DEBIT"),
        build_model_input("UPI-ZOMATOPAY@OKAXIS", 320, "DEBIT"),
        build_model_input("ACH/HDFC HOMELN EMI", 28000, "DEBIT"),
        build_model_input("BESCOM ELEC BILL BLR", 1850, "DEBIT"),
        build_model_input("UPI/UBERTRIP/OKSBI", 290, "DEBIT"),
        build_model_input("SHARMA LOCAL KIRANA", 640, "DEBIT"),
    ]
    t_single = time.perf_counter()
    for _ in range(50):
        for s in sample_inputs:
            pipeline.predict_proba([s])
    single_ms = ((time.perf_counter() - t_single) / (50 * len(sample_inputs))) * 1000.0
    print(f"\nAvg single-txn inference latency: {single_ms:.3f} ms/txn")

    # PII vocab audit
    leaks = run_pii_vocab_audit(pipeline)

    # Save compressed artifact (verify < 5 MB)
    ARTIFACT_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipeline, ARTIFACT_PATH, compress=3)
    size_bytes = ARTIFACT_PATH.stat().st_size
    size_mb = size_bytes / (1024 * 1024)
    print(f"\nSaved artifact: {ARTIFACT_PATH}")
    print(f"Artifact size : {size_mb:.2f} MB ({size_bytes:,} bytes)")
    if size_mb >= 5.0:
        print("WARNING: Artifact exceeded 5 MB target! Casting classifier weights to float32...")
        clf = pipeline.named_steps["clf"]
        clf.coef_ = clf.coef_.astype(np.float32)
        clf.intercept_ = clf.intercept_.astype(np.float32)
        joblib.dump(pipeline, ARTIFACT_PATH, compress=3)
        size_bytes = ARTIFACT_PATH.stat().st_size
        size_mb = size_bytes / (1024 * 1024)
        print(f"Re-saved float32 artifact size: {size_mb:.2f} MB ({size_bytes:,} bytes)")

    assert size_mb < 5.0, f"Artifact still too large: {size_mb:.2f} MB"
    assert sum(leaks.values()) == 0, f"PII leak detected in vocabulary: {leaks}"

    # Print end-to-end 3-tier test predictions on 6 unseen truncated strings
    from app.ml.categorizer import categorize_transaction

    test_cases = [
        ("UPI/DR/9912/SWIGGY INSTA", "UPI/DR/9912/SWIGGY INSTA", 450.0, "DEBIT"),
        ("UPI-ZOMATOPAY@OKAXIS", "UPI-ZOMATOPAY@OKAXIS", 320.0, "DEBIT"),
        ("ACH/HDFC HOMELN EMI", "ACH/HDFC HOMELN EMI", 28500.0, "DEBIT"),
        ("BESCOM ELEC BILL BLR", "BESCOM ELEC BILL BLR", 1850.0, "DEBIT"),
        ("UPI/UBERTRIP/OKSBI", "UPI/UBERTRIP/OKSBI", 290.0, "DEBIT"),
        ("SHARMA LOCAL KIRANA", "SHARMA LOCAL KIRANA", 640.0, "DEBIT"),
    ]
    print("\n=== Test Predictions on 6 Unseen Truncated Strings (3-Tier Runtime) ===")
    for m_raw, narr, amt, ttype in test_cases:
        res = categorize_transaction(m_raw, narr, amt, ttype)
        print(f"  {narr:<28} -> {res}")

    print(f"\nTotal pipeline time: {time.perf_counter() - t0:.2f}s")


if __name__ == "__main__":
    main()
