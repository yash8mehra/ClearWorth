import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import AfterValidator, BaseModel, EmailStr, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.db import system_session
from app.links import confirm_email, request_link, reset_password
from app.models import AuthSession, User
from app.security import (
    hash_password,
    hash_token,
    limit_attempts,
    new_session_token,
    verify_password,
)

COOKIE = "clearworth_session"

router = APIRouter(prefix="/api/auth", tags=["auth"])

Email = Annotated[EmailStr, AfterValidator(str.lower)]
NewPassword = Annotated[str, Field(min_length=10, max_length=128)]

NO_EMAIL = (
    "This copy of ClearWorth can't send email. Whoever runs it can make you a link to choose a "
    "new password. The README says how."
)


class SignupIn(BaseModel):
    email: Email
    password: NewPassword


class LoginIn(BaseModel):
    email: Email
    password: str = Field(max_length=128)


class ForgotIn(BaseModel):
    email: Email


class ConfirmIn(BaseModel):
    token: str = Field(max_length=100)


class ResetIn(ConfirmIn):
    password: NewPassword


class UserOut(BaseModel):
    email: str
    # Null when this copy can't send email, so there is nothing to ask of anyone.
    email_verified: bool | None


def describe(user: User) -> UserOut:
    verified = user.email_verified_at is not None if get_settings().can_send_email else None
    return UserOut(email=user.email, email_verified=verified)


def signed_in_user(
    clearworth_session: Annotated[str | None, Cookie()] = None,
) -> User | None:
    if clearworth_session:
        with system_session() as db:
            return db.scalar(
                select(User)
                .join(AuthSession, AuthSession.user_id == User.id)
                .where(
                    AuthSession.token_hash == hash_token(clearworth_session),
                    AuthSession.expires_at > dt.datetime.now(dt.UTC),
                )
            )
    return None


SignedInUser = Annotated[User | None, Depends(signed_in_user)]


def current_user(user: SignedInUser) -> User:
    if user is None:
        raise HTTPException(401, "Log in to continue.")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def start_session(user: User, response: Response) -> None:
    token, token_hash, expires_at = new_session_token()
    with system_session() as db:
        db.execute(
            delete(AuthSession).where(
                AuthSession.user_id == user.id, AuthSession.expires_at <= dt.datetime.now(dt.UTC)
            )
        )
        db.add(AuthSession(token_hash=token_hash, user_id=user.id, expires_at=expires_at))
    # SameSite=Lax keeps the cookie off cross-site POST and DELETE requests, which is the
    # protection against cross-site request forgery.
    response.set_cookie(
        COOKIE,
        token,
        expires=expires_at,
        httponly=True,
        samesite="lax",
        secure=get_settings().cookie_secure,
    )


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post("/signup", status_code=201)
def signup(body: SignupIn, request: Request, response: Response) -> UserOut | None:
    """Create an account and log in. With email, answer null instead and send a link.

    With email, everything here is the same whether or not the address has an account. The
    worker finds that out, and only the email says it.
    """
    settings = get_settings()
    limit = settings.signups_per_hour
    limit_attempts("signup-ip", client_ip(request), limit=limit, window_seconds=3600)
    password_hash = hash_password(body.password)
    if settings.can_send_email:
        limit_attempts("signup-email", body.email, limit=5, window_seconds=3600)
        request_link("signup", body.email, password_hash=password_hash)
        response.status_code = 202
        return None
    user = User(email=body.email, password_hash=password_hash)
    try:
        with system_session() as db:
            db.add(user)
    except IntegrityError:
        raise HTTPException(409, "An account with this email already exists. Log in.") from None
    start_session(user, response)
    return describe(user)


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response) -> UserOut:
    limit_attempts("login-ip", client_ip(request), limit=50, window_seconds=900)
    limit_attempts("login-email", body.email, limit=10, window_seconds=900)
    with system_session() as db:
        user = db.scalar(select(User).where(User.email == body.email))
    if not verify_password(user.password_hash if user else None, body.password):
        problem = "That email and password don't match."
        if get_settings().can_send_email:
            # Said to everyone, because saying it only to some would tell who has an account.
            problem += " If you just signed up, open the link in our email first."
        raise HTTPException(401, problem)
    start_session(user, response)
    return describe(user)


@router.post("/confirm", status_code=204)
def confirm(body: ConfirmIn) -> None:
    """Finish a sign-up or verify an address, with the link from the email.

    This logs nobody in. Someone can sign up with an address that isn't theirs, and its owner
    would then be using an account that a stranger knows the password of.
    """
    if not confirm_email(body.token):
        raise HTTPException(
            400, "This link has run out or was already used. Try to log in, or sign up again."
        )


@router.post("/forgot", status_code=202)
def forgot(body: ForgotIn, request: Request) -> None:
    """Send a link to choose a new password. The answer is the same without an account."""
    if not get_settings().can_send_email:
        raise HTTPException(503, NO_EMAIL)
    limit_attempts("forgot-ip", client_ip(request), limit=20, window_seconds=3600)
    limit_attempts("forgot-email", body.email, limit=5, window_seconds=3600)
    request_link("reset", body.email)


@router.post("/reset", status_code=204)
def reset(body: ResetIn) -> None:
    if not reset_password(body.token, body.password):
        raise HTTPException(400, "This link has run out or was already used. Ask for a new one.")


@router.post("/logout", status_code=204)
def logout(response: Response, clearworth_session: Annotated[str | None, Cookie()] = None) -> None:
    if clearworth_session:
        with system_session() as db:
            db.execute(
                delete(AuthSession).where(AuthSession.token_hash == hash_token(clearworth_session))
            )
    response.delete_cookie(COOKIE)


@router.get("/me")
def me(user: SignedInUser) -> UserOut | None:
    """Null when nobody is logged in, which is not an error on the log in page."""
    return describe(user) if user else None
