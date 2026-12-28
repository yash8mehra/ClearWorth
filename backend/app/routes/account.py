from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from app.config import get_settings
from app.db import system_session, user_session
from app.links import request_link, set_password
from app.models import BankConnection, User
from app.routes.auth import COOKIE, NO_EMAIL, CurrentUser, NewPassword
from app.routes.connections import end_bank_access
from app.security import hash_token, limit_attempts, verify_password

router = APIRouter(prefix="/api/account", tags=["account"])


class DeleteIn(BaseModel):
    password: str = Field(default="", max_length=128)


class PasswordIn(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: NewPassword


@router.post("/password", status_code=204)
def change_password(
    body: PasswordIn, user: CurrentUser, clearworth_session: Annotated[str, Cookie()]
) -> None:
    """Change the password, and end every login except this one."""
    limit_attempts("change-password", str(user.id), limit=10, window_seconds=900)
    if not verify_password(user.password_hash, body.current_password):
        raise HTTPException(403, "Your current password isn't right. Nothing was changed.")
    with system_session() as db:
        set_password(db, user.id, body.new_password, keep_login=hash_token(clearworth_session))


@router.post("/verify-email", status_code=202)
def verify_email(user: CurrentUser) -> None:
    if not get_settings().can_send_email:
        raise HTTPException(503, NO_EMAIL)
    limit_attempts("verify-email", str(user.id), limit=5, window_seconds=3600)
    request_link("verify", user.email)


@router.post("/delete", status_code=204)
def delete_account(body: DeleteIn, user: CurrentUser, response: Response) -> None:
    """End access at every bank, then delete the user and everything that belongs to them."""
    # Someone who finds a browser logged in can't do this without the password.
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
