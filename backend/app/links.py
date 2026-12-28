"""Links in emails: to finish a sign-up, verify an address, or choose a new password.

A request only saves what was asked for and queues it. The worker then looks whether the address
has an account, because a website that answered differently, or more slowly, would tell anyone
who asks. Only the hash of a link's token is stored, so the database can't be used to open one.
"""

import datetime as dt
import uuid
from typing import Literal

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import system_session
from app.mail import send
from app.models import AuthSession, EmailLink, User
from app.queue import enqueue_email
from app.security import hash_password, hash_token, new_token

Kind = Literal["signup", "verify", "reset"]

LASTS: dict[Kind, dt.timedelta] = {
    "signup": dt.timedelta(hours=24),
    "verify": dt.timedelta(hours=24),
    "reset": dt.timedelta(hours=1),
}

# What each email says, with {link}, {login} and {forgot} filled in.
SIGNUP = (
    "Finish creating your ClearWorth account",
    """Open this link to finish creating your ClearWorth account:

{link}

It works once, for the next 24 hours. After that, log in with the password you picked.

If you didn't sign up, ignore this email and no account is made.
""",
)
TAKEN = (
    "You already have a ClearWorth account",
    """Someone, probably you, tried to sign up for ClearWorth with this email address. You already have an account, and nothing about it was changed.

Log in: {login}
Forgot your password? {forgot}

If this wasn't you, you can ignore this email.
""",  # noqa: E501
)
VERIFY = (
    "Verify your email for ClearWorth",
    """Open this link to verify that this email address is yours:

{link}

It works once, for the next 24 hours.

If you didn't ask for this, ignore this email.
""",
)
RESET = (
    "Choose a new ClearWorth password",
    """Open this link to choose a new password for ClearWorth:

{link}

It works once, for the next hour. Everyone who is logged in to your account is then logged out.

If you didn't ask for this, ignore this email. Your password stays as it is.
""",
)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _address(page: str) -> str:
    return f"{get_settings().site_url.rstrip('/')}/{page}"


def _arm(link: EmailLink) -> str:
    """Give a link its token, and return its address."""
    token, link.token_hash = new_token()
    # Browsers keep the part after "#" to themselves, so it is in no server's log.
    return _address(f"{'reset' if link.kind == 'reset' else 'confirm'}#{token}")


def request_link(kind: Kind, email: str, *, password_hash: str | None = None) -> None:
    link = EmailLink(
        id=uuid.uuid4(),
        kind=kind,
        email=email,
        password_hash=password_hash,
        expires_at=_now() + LASTS[kind],
    )
    with system_session() as db:
        db.add(link)
    enqueue_email(link.id)


def send_link(link_id: uuid.UUID) -> None:
    """Send what was asked for. If that fails, nothing is saved, so it can be tried again."""
    with system_session() as db:
        link = db.get(EmailLink, link_id)
        if link is None or link.expires_at <= _now():
            return
        user_id = db.scalar(select(User.id).where(User.email == link.email))
        address = ""
        if link.kind == "signup" and user_id:
            subject, body = TAKEN
            db.delete(link)
        elif link.kind != "signup" and not user_id:
            # Writing to people without an account would let anyone send them email from here.
            db.delete(link)
            return
        else:
            subject, body = {"signup": SIGNUP, "verify": VERIFY, "reset": RESET}[link.kind]
            link.user_id = user_id
            address = _arm(link)
            db.flush()
        text = body.format(link=address, login=_address("login"), forgot=_address("forgot"))
        send(link.email, subject, text)


def make_reset_link(email: str) -> str | None:
    """A link to choose a new password, without sending it. None without such an account."""
    with system_session() as db:
        user_id = db.scalar(select(User.id).where(User.email == email))
        if user_id is None:
            return None
        link = EmailLink(
            kind="reset", email=email, user_id=user_id, expires_at=_now() + LASTS["reset"]
        )
        db.add(link)
        return _arm(link)


def _open(db: Session, token: str, *kinds: Kind) -> EmailLink | None:
    return db.scalar(
        select(EmailLink)
        .where(
            EmailLink.token_hash == hash_token(token),
            EmailLink.kind.in_(kinds),
            EmailLink.expires_at > _now(),
        )
        # Opened twice at once, the second one waits here and then finds nothing.
        .with_for_update()
    )


def confirm_email(token: str) -> bool:
    """Create the account that the link is for, or mark its address as verified."""
    try:
        with system_session() as db:
            link = _open(db, token, "signup", "verify")
            if link is None:
                return False
            if link.kind == "signup":
                user = User(
                    email=link.email, password_hash=link.password_hash, email_verified_at=_now()
                )
                db.add(user)
                db.flush()
            else:
                db.execute(
                    update(User).where(User.id == link.user_id).values(email_verified_at=_now())
                )
            db.execute(
                delete(EmailLink).where(
                    EmailLink.email == link.email, EmailLink.kind.in_(("signup", "verify"))
                )
            )
    except IntegrityError:
        # The address got an account since, through another link.
        return False
    return True


def reset_password(token: str, password: str) -> bool:
    with system_session() as db:
        link = _open(db, token, "reset")
        if link is None:
            return False
        set_password(db, link.user_id, password)
    return True


def set_password(
    db: Session, user_id: uuid.UUID, password: str, *, keep_login: bytes | None = None
) -> None:
    """Change a password, and end every login and link that could undo that."""
    db.execute(update(User).where(User.id == user_id).values(password_hash=hash_password(password)))
    logins = delete(AuthSession).where(AuthSession.user_id == user_id)
    if keep_login is not None:
        logins = logins.where(AuthSession.token_hash != keep_login)
    db.execute(logins)
    db.execute(delete(EmailLink).where(EmailLink.user_id == user_id, EmailLink.kind == "reset"))


def forget_old_links() -> None:
    with system_session() as db:
        db.execute(delete(EmailLink).where(EmailLink.expires_at <= _now()))
