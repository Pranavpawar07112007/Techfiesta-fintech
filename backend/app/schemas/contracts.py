from datetime import date, datetime
from math import isfinite
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, field_validator


NonNegativeAmount = Annotated[FiniteFloat, Field(ge=0)]


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ResponseModel(BaseModel):
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)


class AccountRow(ResponseModel):
    id: str
    name: str
    balance: FiniteFloat
    user_id: str
    account_type: str | None = None
    currency: str = "INR"


class ProfileRow(ResponseModel):
    user_id: str
    liquidity_buffer_target: FiniteFloat | None = None
    monthly_income_estimate: FiniteFloat | None = None
    webhook_secret: str | None = None


class AccountsResponse(ResponseModel):
    accounts: list[AccountRow]
    profile: ProfileRow | None


class ProfileUpdate(RequestModel):
    liquidity_buffer_target: NonNegativeAmount | None = None
    monthly_income_estimate: NonNegativeAmount | None = None


class TransactionCreate(RequestModel):
    description: str = Field(min_length=1, max_length=500)
    amount: FiniteFloat
    category: str = Field(min_length=1, max_length=100)
    txn_timestamp: datetime | None = None
    merchant_name: str | None = Field(default=None, max_length=200)
    transaction_type: Literal["income", "expense", "transfer"] | None = None
    account_id: str | None = None
    payment_method: str | None = Field(default=None, max_length=50)
    source: Literal["manual", "csv", "image", "pdf", "sms", "upi", "bank"] = "manual"
    metadata: dict[str, object] = Field(default_factory=dict)

    @field_validator("metadata")
    @classmethod
    def metadata_values_must_be_finite(cls, value: dict[str, object]) -> dict[str, object]:
        def check(item: object) -> None:
            if isinstance(item, float) and not isfinite(item):
                raise ValueError("metadata values must be finite")
            if isinstance(item, dict):
                for nested in item.values():
                    check(nested)
            elif isinstance(item, list):
                for nested in item:
                    check(nested)

        check(value)
        return value


class TransactionRow(ResponseModel):
    id: str
    user_id: str
    description: str
    amount: FiniteFloat
    category: str
    txn_timestamp: datetime
    merchant_name: str | None = None
    transaction_type: str | None = None
    account_id: str | None = None
    payment_method: str | None = None
    source: str | None = None


class TransactionListResponse(ResponseModel):
    transactions: list[TransactionRow]


class TransactionDeleteResponse(ResponseModel):
    deleted: bool


class MerchantRuleCreate(RequestModel):
    merchant_name: str = Field(min_length=1, max_length=200)
    category: str = Field(min_length=1, max_length=100)


class MerchantRuleRow(ResponseModel):
    id: str
    user_id: str
    merchant_name: str
    category: str


class MerchantRulesResponse(ResponseModel):
    rules: list[MerchantRuleRow]


class SubscriptionRow(ResponseModel):
    id: str
    user_id: str
    merchant_name: str
    avg_amount: NonNegativeAmount
    frequency: str
    next_expected_at: datetime | None = None
    last_transaction_at: datetime | None = None
    currency: str = "INR"


class SubscriptionsResponse(ResponseModel):
    subscriptions: list[SubscriptionRow]


class CategorizeRequest(RequestModel):
    description: str = Field(min_length=1, max_length=500)
    merchant_name: str | None = Field(default=None, max_length=200)
    amount: FiniteFloat | None = None


class CategorizeResponse(ResponseModel):
    category: str
    confidence: Annotated[FiniteFloat, Field(ge=0, le=1)]
    rationale: str


class FeedbackRequest(RequestModel):
    merchant_name: str = Field(min_length=1, max_length=200)
    category: str = Field(min_length=1, max_length=100)


class FeedbackResponse(ResponseModel):
    rule: MerchantRuleRow
    updated_transactions: int


class RecurringTransaction(RequestModel):
    merchant_name: str = Field(min_length=1, max_length=200)
    amount: NonNegativeAmount
    txn_timestamp: datetime


class RecurringRequest(RequestModel):
    transactions: list[RecurringTransaction] = Field(default_factory=list, max_length=1000)


class RecurringItem(ResponseModel):
    merchant_name: str
    avg_amount: NonNegativeAmount
    frequency: str
    next_expected_at: date
    currency: str = "INR"


class RecurringResponse(ResponseModel):
    subscriptions: list[RecurringItem]


class ForecastRequest(RequestModel):
    months: Annotated[int, Field(default=3, ge=1, le=12)]
    current_balance: FiniteFloat = 0
    monthly_income: NonNegativeAmount = 0
    monthly_expenses: NonNegativeAmount = 0


class ForecastPeriod(ResponseModel):
    month: str
    projected_balance: FiniteFloat
    expected_income: NonNegativeAmount
    expected_expenses: NonNegativeAmount
    currency: str = "INR"


class ForecastResponse(ResponseModel):
    forecast: list[ForecastPeriod]


class WhatIfRequest(RequestModel):
    current_balance: FiniteFloat
    monthly_income: NonNegativeAmount
    monthly_expenses: NonNegativeAmount
    spending_change_percent: Annotated[FiniteFloat, Field(ge=-100, le=500)]


class WhatIfResponse(ResponseModel):
    current_month_end_balance: FiniteFloat
    scenario_month_end_balance: FiniteFloat
    difference: FiniteFloat
    currency: str = "INR"


class DriftRequest(RequestModel):
    recent_expense_total: NonNegativeAmount
    baseline_expense_total: NonNegativeAmount


class DriftResponse(ResponseModel):
    drift_detected: bool
    drift_score: Annotated[FiniteFloat, Field(ge=0)]
    summary: str


class HealthScoreRequest(RequestModel):
    monthly_income: NonNegativeAmount
    monthly_expenses: NonNegativeAmount
    savings_balance: NonNegativeAmount
    debt_balance: NonNegativeAmount = 0


class HealthScoreResponse(ResponseModel):
    score: Annotated[int, Field(ge=0, le=100)]
    band: Literal["needs_attention", "fair", "good", "excellent"]
    factors: list[str]
    currency: str = "INR"
