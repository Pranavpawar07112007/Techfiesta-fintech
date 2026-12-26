from fastapi import HTTPException, status
from postgrest.exceptions import APIError


def raise_database_error(error: APIError) -> None:
    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail="Supabase request failed",
    ) from error
