from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from postgrest.exceptions import APIError
from supabase import Client

from app.core.auth import AuthUser, verify_supabase_jwt
from app.core.db_errors import raise_database_error
from app.core.supabase_client import get_user_supabase
from app.schemas.contracts import (
    MerchantRuleCreate,
    MerchantRuleRow,
    MerchantRulesResponse,
    TransactionCreate,
    TransactionDeleteResponse,
    TransactionListResponse,
    TransactionRow,
)


router = APIRouter(tags=["transactions"])


@router.get("/api/v1/transactions", response_model=TransactionListResponse)
def list_transactions(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    category: Annotated[str | None, Query(max_length=100)] = None,
    search: Annotated[str | None, Query(max_length=100)] = None,
) -> TransactionListResponse:
    query = (
        client.table("transactions")
        .select("*")
        .eq("user_id", user.user_id)
        .order("txn_timestamp", desc=True)
        .limit(limit)
    )
    if category:
        query = query.eq("category", category)
    if search:
        escaped = search.replace("\\", "\\\\").replace('"', '\\"')
        query = query.or_(
            f'description.ilike."%{escaped}%",merchant_name.ilike."%{escaped}%"'
        )
    try:
        result = query.execute()
    except APIError as exc:
        raise_database_error(exc)
    return TransactionListResponse(transactions=result.data or [])


@router.post(
    "/api/v1/transactions",
    response_model=TransactionRow,
    status_code=status.HTTP_201_CREATED,
)
def create_transaction(
    payload: TransactionCreate,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> TransactionRow:
    row = payload.model_dump(mode="json", exclude_none=True)
    row["user_id"] = user.user_id
    try:
        result = client.table("transactions").insert(row).execute()
    except APIError as exc:
        raise_database_error(exc)
    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Supabase did not return the inserted transaction",
        )
    return TransactionRow.model_validate(result.data[0])


@router.delete(
    "/api/v1/transactions/{txn_id}",
    response_model=TransactionDeleteResponse,
)
def delete_transaction(
    txn_id: str,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> TransactionDeleteResponse:
    try:
        result = (
            client.table("transactions")
            .delete()
            .eq("id", txn_id)
            .eq("user_id", user.user_id)
            .select("id")
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)
    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Transaction not found",
        )
    return TransactionDeleteResponse(deleted=True)


@router.get("/api/v1/rules", response_model=MerchantRulesResponse)
def list_rules(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> MerchantRulesResponse:
    try:
        result = (
            client.table("merchant_rules")
            .select("*")
            .eq("user_id", user.user_id)
            .order("created_at", desc=True)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)
    return MerchantRulesResponse(rules=result.data or [])


@router.post(
    "/api/v1/rules",
    response_model=MerchantRuleRow,
    status_code=status.HTTP_200_OK,
)
def upsert_rule(
    payload: MerchantRuleCreate,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> MerchantRuleRow:
    row = payload.model_dump()
    row["merchant_name"] = row["merchant_name"].strip().lower()
    row["user_id"] = user.user_id
    try:
        result = (
            client.table("merchant_rules")
            .upsert(row, on_conflict="user_id,merchant_name")
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)
    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Supabase did not return the saved merchant rule",
        )
    return MerchantRuleRow.model_validate(result.data[0])
