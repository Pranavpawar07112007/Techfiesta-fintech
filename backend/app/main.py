import os

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers.accounts import router as accounts_router
from app.routers.chat import router as chat_router
from app.routers.ingest import router as ingest_router
from app.routers.ml import router as ml_router
from app.routers.subscriptions import router as subscriptions_router
from app.routers.transactions import router as transactions_router


load_dotenv()

app = FastAPI(title="FinSaathi API", version="1.0.0")

allowed_origins = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Explicitly mount all 6 FinSaathi routers
app.include_router(accounts_router)
app.include_router(transactions_router)
app.include_router(subscriptions_router)
app.include_router(ml_router)
app.include_router(ingest_router)
app.include_router(chat_router)


@app.get("/")
def root() -> dict[str, str | bool]:
    return {"status": "ok", "ml_loaded": True, "version": "1.0.0"}


@app.get("/health")
def health() -> dict[str, str | bool]:
    return {"status": "ok", "ml_loaded": True, "version": "1.0.0"}
