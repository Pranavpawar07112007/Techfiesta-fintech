"""FastAPI ingestion router matching docs/api-contract.json."""

from __future__ import annotations

import asyncio
from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends, File, Form, Header, HTTPException, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from supabase import Client

from app.core.auth import AuthUser, verify_supabase_jwt
from app.core.supabase_client import get_service_supabase, get_user_supabase
from app.ingestion.channels import (
    ingest_csv_statement,
    ingest_gmail_alerts,
    ingest_pdf_statement,
    ingest_rebit_demo,
    ingest_sms_webhook,
)

router = APIRouter(prefix="/api/v1/ingest", tags=["ingest"])


class RebitDemoRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    persona: str = Field(default="salaried_in_drift", max_length=64)


class GmailSyncRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    gmail_access_token: str = Field(min_length=1)
    max_messages: int = Field(default=50, ge=1, le=100)


class SmsWebhookRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    sender: str = Field(default="BANK-ALERT", max_length=120)
    body: str = Field(min_length=1, max_length=2000)
    received_at: str | None = Field(default=None, max_length=64)


@router.post("/rebit-demo")
def rebit_demo(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
    payload: RebitDemoRequest | None = Body(default=None),
) -> dict[str, Any]:
    persona = payload.persona if payload is not None else "salaried_in_drift"
    return ingest_rebit_demo(client=client, user_id=user.user_id, persona=persona)


@router.post("/pdf")
async def upload_pdf(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
    file: UploadFile = File(...),
    account_id: Annotated[str | None, Form()] = None,
    password: Annotated[str | None, Form()] = None,
) -> dict[str, Any]:
    if file.content_type and "pdf" not in file.content_type.lower() and not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Only PDF bank e-statement files are accepted.",
        )
    pdf_bytes = await file.read()
    clean_account_id = account_id.strip() if account_id and account_id.strip() else None
    clean_password = password if password else None
    return await asyncio.to_thread(
        ingest_pdf_statement,
        client=client,
        user_id=user.user_id,
        pdf_bytes=pdf_bytes,
        account_id=clean_account_id,
        password=clean_password,
    )


@router.post("/csv")
async def upload_csv(
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
    file: UploadFile = File(...),
    account_id: Annotated[str | None, Form()] = None,
) -> dict[str, Any]:
    if not (file.filename or "").lower().endswith(".csv"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Only CSV bank statement files are accepted.",
        )
    csv_bytes = await file.read()
    clean_account_id = account_id.strip() if account_id and account_id.strip() else None
    return await asyncio.to_thread(
        ingest_csv_statement,
        client=client,
        user_id=user.user_id,
        csv_bytes=csv_bytes,
        account_id=clean_account_id,
    )


@router.post("/gmail-sync")
def gmail_sync(
    payload: GmailSyncRequest,
    user: Annotated[AuthUser, Depends(verify_supabase_jwt)],
    client: Annotated[Client, Depends(get_user_supabase)],
) -> dict[str, Any]:
    return ingest_gmail_alerts(
        client=client,
        user_id=user.user_id,
        gmail_access_token=payload.gmail_access_token,
        max_messages=payload.max_messages,
    )


@router.post("/sms-webhook")
def sms_webhook(
    payload: SmsWebhookRequest,
    x_webhook_secret: Annotated[str | None, Header(alias="X-Webhook-Secret")] = None,
) -> dict[str, Any]:
    service_client = get_service_supabase()
    return ingest_sms_webhook(
        service_client=service_client,
        webhook_secret=x_webhook_secret or "",
        sender=payload.sender,
        body=payload.body,
        received_at=payload.received_at,
    )
