import os
from typing import Annotated

from fastapi import Depends, HTTPException, status
from supabase import Client, ClientOptions, create_client

from app.core.auth import AuthUser, verify_supabase_jwt


def _required_setting(name: str) -> str:
    value = os.getenv(name)
    if not value:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"{name} is not configured",
        )
    return value


def _new_client(key: str) -> Client:
    return create_client(
        _required_setting("SUPABASE_URL"),
        key,
        options=ClientOptions(
            auto_refresh_token=False,
            persist_session=False,
        ),
    )


def get_user_supabase(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
) -> Client:
    client = _new_client(_required_setting("SUPABASE_ANON_KEY"))
    client.postgrest.auth(user.access_token)
    return client


def get_service_supabase() -> Client:
    return _new_client(_required_setting("SUPABASE_SERVICE_ROLE_KEY"))
