import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from postgrest.exceptions import APIError
from supabase import Client

from app.core.auth import AuthUser, verify_supabase_jwt
from app.core.db_errors import raise_database_error
from app.core.supabase_client import get_service_supabase, get_user_supabase
from app.schemas.contracts import (
    AccountsResponse,
    ProfileRow,
    ProfileUpdate,
)


router = APIRouter(tags=["accounts"])


@router.get("/api/v1/accounts", response_model=AccountsResponse)
def list_accounts(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> AccountsResponse:
    try:
        accounts_result = (
            client.table("accounts")
            .select("*")
            .eq("user_id", user.user_id)
            .order("created_at", desc=True)
            .execute()
        )
        profile_result = (
            client.table("profiles")
            .select(
                "user_id,liquidity_buffer_target,monthly_income_estimate,webhook_secret"
            )
            .eq("user_id", user.user_id)
            .limit(1)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)

    profile_data = profile_result.data or []
    if not profile_data:
        try:
            created = (
                client.table("profiles")
                .upsert(
                    {
                        "user_id": user.user_id,
                        "liquidity_buffer_target": 15000,
                        "monthly_income_estimate": 0,
                        "webhook_secret": secrets.token_hex(16),
                    },
                    on_conflict="user_id",
                )
                .execute()
            )
            profile_data = created.data or []
        except APIError as exc:
            raise_database_error(exc)
    elif not profile_data[0].get("webhook_secret"):
        try:
            updated = (
                client.table("profiles")
                .update({"webhook_secret": secrets.token_hex(16)})
                .eq("user_id", user.user_id)
                .execute()
            )
            if updated.data:
                profile_data = updated.data
        except APIError as exc:
            raise_database_error(exc)

    return AccountsResponse(
        accounts=accounts_result.data or [],
        profile=ProfileRow.model_validate(profile_data[0]) if profile_data else None,
    )


@router.patch("/api/v1/accounts/profile", response_model=ProfileRow)
def update_profile(
    payload: ProfileUpdate,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> ProfileRow:
    updates = payload.model_dump(exclude_unset=True, exclude_none=True)
    if not updates:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Provide at least one profile field to update",
        )

    try:
        result = (
            client.table("profiles")
            .upsert(
                {"user_id": user.user_id, **updates},
                on_conflict="user_id",
            )
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)

    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found",
        )
    return ProfileRow.model_validate(result.data[0])


@router.delete("/api/v1/accounts/me")
def delete_my_account(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
) -> dict[str, bool | str]:
    """Permanently delete the authenticated user's financial data and Auth account."""
    admin = get_service_supabase()
    uid = user.user_id

    try:
        for table in ("transactions", "subscriptions", "merchant_rules", "accounts", "profiles"):
            admin.table(table).delete().eq("user_id", uid).execute()
    except APIError as exc:
        raise_database_error(exc)

    try:
        admin.auth.admin.delete_user(uid)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Deleted user data, but failed to delete auth user: {exc}",
        ) from exc

    return {"deleted": True, "user_id": uid}
