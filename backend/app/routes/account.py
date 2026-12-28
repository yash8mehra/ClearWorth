from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from app.db import system_session, user_session
from app.models import DEMO_DOMAIN, BankConnection, User
from app.routes.auth import COOKIE, CurrentUser
from app.routes.connections import end_bank_access
from app.security import limit_attempts, verify_password

router = APIRouter(prefix="/api/account", tags=["account"])


class DeleteIn(BaseModel):
    password: str = Field(default="", max_length=128)


@router.post("/delete", status_code=204)
def delete_account(body: DeleteIn, user: CurrentUser, response: Response) -> None:
    """End access at every bank, then delete the user and everything that belongs to them."""
    # Someone who finds a browser logged in can't do this without the password. Nobody knows
    # the password of a demo account.
    if not user.email.endswith(DEMO_DOMAIN):
        limit_attempts("delete-account", str(user.id), limit=10, window_seconds=900)
        if not verify_password(user.password_hash, body.password):
            raise HTTPException(403, "That password isn't right. Nothing was deleted.")
    with user_session(user.id) as db:
        connections = db.scalars(
            select(BankConnection).where(BankConnection.user_id == user.id)
        ).all()
    # A failure stops here, so that no bank stays connected without an account to end it from.
    for connection in connections:
        end_bank_access(connection)
    # Every other table hangs off the user, so their rows go too.
    with system_session() as db:
        db.execute(delete(User).where(User.id == user.id))
    response.delete_cookie(COOKIE)
