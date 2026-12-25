from typing import Annotated

from fastapi import APIRouter, Depends
from postgrest.exceptions import APIError
from supabase import Client

from app.core.auth import AuthUser, verify_supabase_jwt
from app.core.db_errors import raise_database_error
from app.core.supabase_client import get_user_supabase
from app.schemas.contracts import SubscriptionsResponse


router = APIRouter(tags=["subscriptions"])


@router.get("/api/v1/subscriptions", response_model=SubscriptionsResponse)
def list_subscriptions(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> SubscriptionsResponse:
    try:
        result = (
            client.table("subscriptions")
            .select("*")
            .eq("user_id", user.user_id)
            .order("avg_amount", desc=True)
            .execute()
        )
    except APIError as exc:
        raise_database_error(exc)
    return SubscriptionsResponse(subscriptions=result.data or [])
