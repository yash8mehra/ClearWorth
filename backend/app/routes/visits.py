from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.routes.auth import client_ip
from app.security import limit_attempts
from app.visits import count_visit

router = APIRouter(prefix="/api/visits", tags=["visits"])


class VisitIn(BaseModel):
    # A fixed list, so nobody can fill the counts with names of their own.
    page: Literal[
        "/",
        "/login",
        "/signup",
        "/privacy",
        "/terms",
        "/spending",
        "/forecast",
        "/what-if",
        "/goals",
        "/transactions",
        "/accounts",
        "/account",
    ]


@router.post("", status_code=204)
def visit(body: VisitIn, request: Request) -> None:
    try:
        limit_attempts("visit-ip", client_ip(request), limit=200, window_seconds=3600)
    except HTTPException:
        # Not counted, and not worth an error on the visitor's page.
        return
    count_visit(body.page)
