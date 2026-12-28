import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import AfterValidator, BaseModel, EmailStr, Field
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.db import system_session
from app.models import DEMO_DOMAIN, AuthSession, User
from app.security import (
    hash_password,
    hash_session_token,
    limit_attempts,
    new_session_token,
    verify_password,
)

COOKIE = "clearworth_session"

router = APIRouter(prefix="/api/auth", tags=["auth"])

Email = Annotated[EmailStr, AfterValidator(str.lower)]


class SignupIn(BaseModel):
    email: Email
    password: str = Field(min_length=10, max_length=128)


class LoginIn(BaseModel):
    email: Email
    password: str = Field(max_length=128)


class UserOut(BaseModel):
    email: str
    demo: bool

    @classmethod
    def of(cls, user: User) -> "UserOut":
        return cls(email=user.email, demo=user.email.endswith(DEMO_DOMAIN))


def signed_in_user(
    clearworth_session: Annotated[str | None, Cookie()] = None,
) -> User | None:
    if clearworth_session:
        with system_session() as db:
            return db.scalar(
                select(User)
                .join(AuthSession, AuthSession.user_id == User.id)
                .where(
                    AuthSession.token_hash == hash_session_token(clearworth_session),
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
def signup(body: SignupIn, request: Request, response: Response) -> UserOut:
    if not get_settings().signups_open:
        raise HTTPException(403, "Sign-up is closed here. Try a demo account instead.")
    limit = get_settings().signups_per_hour
    limit_attempts("signup-ip", client_ip(request), limit=limit, window_seconds=3600)
    user = User(email=body.email, password_hash=hash_password(body.password))
    try:
        with system_session() as db:
            db.add(user)
    except IntegrityError:
        raise HTTPException(409, "An account with this email already exists. Log in.") from None
    start_session(user, response)
    return UserOut.of(user)


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response) -> UserOut:
    limit_attempts("login-ip", client_ip(request), limit=50, window_seconds=900)
    limit_attempts("login-email", body.email, limit=10, window_seconds=900)
    with system_session() as db:
        user = db.scalar(select(User).where(User.email == body.email))
    if not verify_password(user.password_hash if user else None, body.password):
        raise HTTPException(401, "That email and password don't match.")
    start_session(user, response)
    return UserOut.of(user)


@router.post("/logout", status_code=204)
def logout(response: Response, clearworth_session: Annotated[str | None, Cookie()] = None) -> None:
    if clearworth_session:
        with system_session() as db:
            db.execute(
                delete(AuthSession).where(
                    AuthSession.token_hash == hash_session_token(clearworth_session)
                )
            )
    response.delete_cookie(COOKIE)


@router.get("/me")
def me(user: SignedInUser) -> UserOut | None:
    """Null when nobody is logged in, which is not an error on the log in page."""
    return UserOut.of(user) if user else None
