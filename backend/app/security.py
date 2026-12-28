"""Passwords, login sessions, bank token encryption and rate limits."""

import datetime as dt
import hashlib
import secrets
import threading

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.fernet import Fernet, MultiFernet
from fastapi import HTTPException

from app.config import get_settings
from app.queue import get_redis

_hasher = PasswordHasher()
# Every hash takes 64 MB while it runs. Without this, one visitor who sends many logins at once
# could use up the memory of a small server. The others wait their turn, for a moment.
_hashing = threading.BoundedSemaphore(4)
# Checked when an email is unknown, so that both cases take the same time.
_UNKNOWN_USER_HASH = _hasher.hash(secrets.token_urlsafe())


def hash_password(password: str) -> str:
    with _hashing:
        return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        with _hashing:
            _hasher.verify(password_hash or _UNKNOWN_USER_HASH, password)
    except (VerificationError, InvalidHashError):
        return False
    return password_hash is not None


def new_session_token() -> tuple[str, bytes, dt.datetime]:
    """Return the cookie value, the hash to store, and the expiry time."""
    token = secrets.token_urlsafe(32)
    expires_at = dt.datetime.now(dt.UTC) + dt.timedelta(days=get_settings().session_days)
    return token, hash_session_token(token), expires_at


def hash_session_token(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def _cipher() -> MultiFernet:
    keys = get_settings().token_encryption_keys.get_secret_value().split(",")
    return MultiFernet([Fernet(key.strip()) for key in keys])


def encrypt_token(token: str) -> bytes:
    return _cipher().encrypt(token.encode())


def decrypt_token(encrypted: bytes) -> str:
    return _cipher().decrypt(encrypted).decode()


def limit_attempts(kind: str, subject: str, *, limit: int, window_seconds: int) -> None:
    """Allow `limit` attempts per window for one subject, such as an IP or an email."""
    digest = hashlib.sha256(subject.encode()).hexdigest()
    key = f"attempts:{kind}:{digest}"
    with get_redis().pipeline() as pipe:
        pipe.set(key, 0, ex=window_seconds, nx=True)
        pipe.incr(key)
        count = pipe.execute()[1]
    if count > limit:
        raise HTTPException(429, "Too many attempts. Wait a few minutes and try again.")
