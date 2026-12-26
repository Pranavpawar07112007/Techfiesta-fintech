"""Tool-grounded Gemini AI Advisor for FinSaathi (Track 5 — Ved).

Uses the `google-genai` Python SDK Chat API with automatic function calling
bound strictly to deterministic Python ML functions. Every numeric figure
returned to the user originates from Python ML tools, never from LLM math.
"""

from __future__ import annotations

import os
import re
from typing import Any, Protocol

from google import genai
from google.genai import types

SYSTEM_PROMPT = (
    "You are FinSaathi AI Advisor, a precision personal finance copilot for Indian "
    "users (INR). "
    "NEVER invent balances, EMIs, or forecasts. ALWAYS call the provided Python "
    "tools to fetch deterministic health scores, 60-day P10/P50/P90 forecasts, "
    "ADWIN lifestyle-drift alerts, or What-If simulations. Explain trade-offs "
    "clearly in ₹ using Indian numbering (e.g., ₹1,10,000)."
)

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
_FALLBACK_MODELS = ("gemini-2.5-flash", "gemini-2.5-flash-lite")

_client: genai.Client | None = None


def _get_genai_client() -> genai.Client:
    """Lazily initialize the google-genai client so imports work in tests."""
    global _client
    if _client is None:
        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY environment variable is not set.")
        _client = genai.Client(api_key=api_key)
    return _client


def _fallback_scrub_pii(text: str) -> str:
    """Defense-in-depth PII scrubber if app.ingestion.parser is unavailable."""
    s = re.sub(
        r"\b(A/c|Acct|Account|Card)\s*(?:no\.?\s*)?[Xx*#]*\d{3,16}\b",
        r"\1 [MASKED_ACC]",
        text,
        flags=re.I,
    )
    s = re.sub(
        r"\b[\w.\-]+@[a-zA-Z0-9.\-]{2,}\b",
        lambda m: m.group(0).split("@")[0] + "@[MASKED_VPA]",
        s,
    )
    s = re.sub(
        r"\b(Ref(?:\s*No\.?)?|UTR|Txn(?:\s*ID)?|UPI/)\s*[:#]?\s*[A-Z0-9]{6,22}\b",
        r"\1[MASKED_REF]",
        s,
        flags=re.I,
    )
    s = re.sub(r"\b(?:\+91[\-\s]?)?[6-9]\d{9}\b", "[MASKED_PHONE]", s)
    return s


def scrub_text_for_llm(text: str) -> str:
    """Always scrub Indian PII before sending any user text to Gemini."""
    try:
        from app.ingestion.parser import scrub_pii  # type: ignore[import-not-found]

        return scrub_pii(text)
    except ImportError:
        return _fallback_scrub_pii(text)


class UserContextLoader(Protocol):
    """Contract provided by the FastAPI router to supply RLS-scoped user data."""

    def get_health_inputs(self) -> dict[str, Any]: ...
    def get_forecast_inputs(self) -> dict[str, Any]: ...
    def get_transactions_df(self) -> Any: ...


def _load_ml_functions():
    """Import ML Lead's deterministic modules dynamically to decouple builds."""
    from app.ml.drift import detect_category_drift  # type: ignore[import-not-found]
    from app.ml.forecaster import forecast_cashflow_60d  # type: ignore[import-not-found]
    from app.ml.health_score import (  # type: ignore[import-not-found]
        compute_health_score_from_df,
    )

    return forecast_cashflow_60d, compute_health_score_from_df, detect_category_drift


def _format_history(history: list[dict[str, str]] | None = None) -> list[types.Content]:
    """Build scrubbed multi-turn Content history for google-genai Chat."""
    contents: list[types.Content] = []
    for turn in history or []:
        if turn.get("user"):
            contents.append(
                types.Content(
                    role="user",
                    parts=[types.Part.from_text(text=scrub_text_for_llm(turn["user"]))],
                )
            )
        if turn.get("model"):
            contents.append(
                types.Content(
                    role="model",
                    parts=[types.Part.from_text(text=scrub_text_for_llm(turn["model"]))],
                )
            )
    return contents


def run_grounded_copilot(
    user_message: str,
    history: list[dict[str, str]] | None,
    context_loader: UserContextLoader,
    model: str = DEFAULT_MODEL,
) -> dict[str, Any]:
    """Run tool-grounded Gemini AI Advisor where every figure comes from Python ML.

    Signature matches Prompt 16:
        run_grounded_copilot(user_message, history, context_loader) -> dict

    Returns:
        {"reply": str, "tools_invoked": list[str]}
    """
    forecast_cashflow_60d, compute_health_score_from_df, detect_category_drift = (
        _load_ml_functions()
    )
    client = _get_genai_client()
    tool_trace: list[str] = []

    def get_financial_health() -> dict[str, Any]:
        """Returns the user's deterministic 0-100 financial health score, savings rate, runway months, and DTI."""
        tool_trace.append("get_financial_health")
        return compute_health_score_from_df(**context_loader.get_health_inputs())

    def get_60d_forecast() -> dict[str, Any]:
        """Returns the 60-day P10/P50/P90 balance projection and any liquidity buffer breach dates."""
        tool_trace.append("get_60d_forecast")
        fc = forecast_cashflow_60d(**context_loader.get_forecast_inputs())
        return {k: v for k, v in fc.items() if k != "series"}

    def simulate_what_if(
        extra_monthly_emi: float = 0.0,
        one_time_expense: float = 0.0,
        monthly_income_delta: float = 0.0,
    ) -> dict[str, Any]:
        """Simulates adding a new monthly EMI, one-time expense, or income change over the next 60 days."""
        tool_trace.append("simulate_what_if")
        inputs = context_loader.get_forecast_inputs()
        fc = forecast_cashflow_60d(
            **inputs,
            shocks={
                "extra_monthly_emi": extra_monthly_emi,
                "one_time_expense": one_time_expense,
                "monthly_income_delta": monthly_income_delta,
            },
        )
        return {k: v for k, v in fc.items() if k != "series"}

    def get_lifestyle_drift_alerts() -> dict[str, Any]:
        """Returns River ADWIN lifestyle-creep alerts by spending category."""
        tool_trace.append("get_lifestyle_drift_alerts")
        return detect_category_drift(context_loader.get_transactions_df())

    config = types.GenerateContentConfig(
        system_instruction=SYSTEM_PROMPT,
        tools=[
            get_financial_health,
            get_60d_forecast,
            simulate_what_if,
            get_lifestyle_drift_alerts,
        ],
        temperature=0.2,
    )
    sanitized_prompt = scrub_text_for_llm(user_message)
    candidate_models = list(dict.fromkeys([model or DEFAULT_MODEL, *_FALLBACK_MODELS]))

    last_exc: Exception | None = None
    response = None
    for candidate in candidate_models:
        try:
            chat = client.chats.create(
                model=candidate,
                history=_format_history(history),
                config=config,
            )
            response = chat.send_message(sanitized_prompt)
            break
        except Exception as exc:
            last_exc = exc
            msg = str(exc).upper()
            if "503" in msg or "UNAVAILABLE" in msg or "404" in msg or "NOT_FOUND" in msg:
                continue
            raise

    if response is None:
        raise last_exc or RuntimeError("All Gemini models failed to respond.")

    reply_text = response.text or (
        "I checked your financial tools, but could not format a reply right now. "
        "Please try asking again."
    )
    return {
        "reply": reply_text,
        "tools_invoked": list(dict.fromkeys(tool_trace)),
    }
