from fastapi import FastAPI
from sqlalchemy import text

from app.db import system_session
from app.queue import get_redis
from app.routes import auth, connections, transactions

app = FastAPI(title="ClearWorth", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.include_router(auth.router)
app.include_router(connections.router)
app.include_router(transactions.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    with system_session() as db:
        db.execute(text("SELECT 1"))
    get_redis().ping()
    return {"status": "ok"}
