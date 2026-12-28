"""A ready-made account on the demo bank, for people who want to look around first."""

import secrets
import uuid

from fastapi import APIRouter, Request, Response

from app.bank import get_provider
from app.config import get_settings
from app.db import system_session, user_session
from app.forecast import add_months
from app.models import DEMO_DOMAIN, BankConnection, Budget, Goal, User
from app.queue import enqueue_sync
from app.routes.auth import UserOut, client_ip, start_session
from app.routes.reports import server_today
from app.security import encrypt_token, hash_password, limit_attempts

router = APIRouter(prefix="/api/auth", tags=["auth"])

BUDGETS = {"FOOD_AND_DRINK": 900, "TRANSPORTATION": 220, "GENERAL_MERCHANDISE": 150}
# Name, target, saved so far, and the months until the date, if there is one.
GOALS = [("Trip to Lisbon", 2400, 950, 6), ("New laptop", 1200, 1200, None)]


@router.post("/demo", status_code=201)
def try_demo(request: Request, response: Response) -> UserOut:
    """Everyone gets their own account, so visitors can't see or undo each other's changes."""
    limit = get_settings().demos_per_hour
    limit_attempts("demo-ip", client_ip(request), limit=limit, window_seconds=3600)
    provider = get_provider("demo")
    access_token, item_id = provider.exchange_public_token("demo")
    user = User(
        id=uuid.uuid4(),
        email=f"{secrets.token_hex(8)}{DEMO_DOMAIN}",
        # Nobody knows this password, so the account ends with its session.
        password_hash=hash_password(secrets.token_urlsafe()),
    )
    connection = BankConnection(
        id=uuid.uuid4(),
        user_id=user.id,
        provider="demo",
        provider_item_id=item_id,
        access_token_encrypted=encrypt_token(access_token),
        institution_name="Demo Bank",
        status="syncing",
    )
    with system_session() as db:
        db.add(user)
    with user_session(user.id) as db:
        db.add(connection)
        for category, limit in BUDGETS.items():
            db.add(Budget(user_id=user.id, category=category, monthly_limit=limit))
        for name, target, saved, months in GOALS:
            date = add_months(server_today().replace(day=1), months) if months else None
            db.add(
                Goal(
                    user_id=user.id,
                    name=name,
                    target=target,
                    saved=saved,
                    currency="USD",
                    target_date=date,
                )
            )
    # Queued after the commit, so the worker is sure to find the row.
    enqueue_sync(connection.id)
    start_session(user, response)
    return UserOut.of(user)
