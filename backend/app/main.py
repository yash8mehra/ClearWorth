from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.config import get_settings
from app.db import system_session
from app.queue import get_redis
from app.routes import (
    account,
    accounts,
    auth,
    budgets,
    connections,
    demo,
    goals,
    matches,
    outlook,
    reports,
    transactions,
    visits,
    what_if,
)

docs = get_settings().api_docs
app = FastAPI(
    title="ClearWorth",
    docs_url="/api/docs" if docs else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if docs else None,
)
app.include_router(auth.router)
app.include_router(account.router)
app.include_router(demo.router)
app.include_router(connections.router)
app.include_router(accounts.router)
app.include_router(matches.router)
app.include_router(transactions.router)
app.include_router(reports.router)
app.include_router(outlook.router)
app.include_router(budgets.router)
app.include_router(goals.router)
app.include_router(what_if.router)
app.include_router(visits.router)


def _from_another_site(request: Request) -> bool:
    """Browsers say which site a request comes from. Scripts outside a browser say nothing,
    and they can't borrow a visitor's cookie either."""
    if site := request.headers.get("sec-fetch-site"):
        return site not in ("same-origin", "none")
    origin = request.headers.get("origin")
    try:
        return origin is not None and urlsplit(origin).hostname != request.url.hostname
    except ValueError:
        return True


@app.middleware("http")
async def protect(request: Request, call_next):
    # SameSite=Lax already keeps the login cookie off these requests. This also stops another
    # site from logging a visitor in, which needs no cookie.
    if request.method not in ("GET", "HEAD", "OPTIONS") and _from_another_site(request):
        return JSONResponse({"detail": "This request came from another website."}, 403)
    response = await call_next(request)
    # Answers hold financial data, so no browser or proxy may keep a copy.
    response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def explain_invalid(request: Request, error: RequestValidationError) -> JSONResponse:
    """Say what is wrong without repeating the input, which can be a password."""
    problems = [{key: item[key] for key in ("type", "loc", "msg")} for item in error.errors()]
    return JSONResponse({"detail": problems}, 422)


@app.get("/api/health")
def health() -> dict[str, str]:
    with system_session() as db:
        db.execute(text("SELECT 1"))
    get_redis().ping()
    return {"status": "ok"}
