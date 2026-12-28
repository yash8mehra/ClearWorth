"""Tests run against real Postgres and Redis, because row-level security, upserts and the
queue are what they check. Set TEST_DATABASE_URL and TEST_REDIS_URL to throwaway ones:
both are wiped between tests."""

import datetime as dt
import os
import threading
import uuid
from decimal import Decimal

from cryptography.fernet import Fernet

os.environ |= {
    "DATABASE_URL": os.environ.get(
        "TEST_DATABASE_URL",
        "postgresql+psycopg://postgres:postgres@localhost:5432/clearworth_test",
    ),
    "REDIS_URL": os.environ.get("TEST_REDIS_URL", "redis://localhost:6379/15"),
    "TOKEN_ENCRYPTION_KEYS": Fernet.generate_key().decode(),
    "COOKIE_SECURE": "false",
    # Never sent anywhere, because the sample bank stands in for Plaid.
    "PLAID_CLIENT_ID": "test",
    "PLAID_PRODUCTION_SECRET": "test",
}

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from rq import SimpleWorker  # noqa: E402
from rq.timeouts import TimerDeathPenalty  # noqa: E402
from sqlalchemy import select, text  # noqa: E402

from app.bank import PLAID  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import get_engine, system_session  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account, BankConnection, Transaction, User  # noqa: E402
from app.queue import get_queue, get_redis  # noqa: E402
from tests.sample_bank import SampleBank  # noqa: E402
from tests.sample_mail import SampleMail  # noqa: E402

PASSWORD = "correct horse battery"


@pytest.fixture(scope="session", autouse=True)
def database():
    assert get_engine().url.database.endswith("_test"), "Refusing to wipe a non-test database"
    config = Config("alembic.ini")
    command.downgrade(config, "base")
    command.upgrade(config, "head")
    return config


@pytest.fixture(autouse=True)
def clean(database):
    with system_session() as db:
        db.execute(text("TRUNCATE users CASCADE"))
    get_redis().flushdb()


@pytest.fixture(autouse=True)
def sample_bank(monkeypatch):
    monkeypatch.setattr("app.bank.PlaidProvider", SampleBank)


@pytest.fixture
def mail(monkeypatch):
    """Turn email on, and return the service that receives it. Without this, it is off."""
    with SampleMail(("127.0.0.1", 0)) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        monkeypatch.setenv("SMTP_HOST", "127.0.0.1")
        monkeypatch.setenv("SMTP_PORT", str(server.server_address[1]))
        monkeypatch.setenv("SMTP_SECURITY", "none")
        monkeypatch.setenv("MAIL_FROM", "ClearWorth <hello@clearworth.example>")
        monkeypatch.setenv("SITE_URL", "https://clearworth.example/")
        get_settings.cache_clear()
        yield server
        server.shutdown()
    monkeypatch.undo()
    get_settings.cache_clear()


@pytest.fixture
def signed_up():
    """Create a user and return a client that is logged in as them."""

    def create(email: str) -> TestClient:
        client = TestClient(app)
        response = client.post("/api/auth/signup", json={"email": email, "password": PASSWORD})
        assert response.status_code == 201
        return client

    return create


@pytest.fixture
def run_worker():
    """Work through everything on the queue. The timer-based limit also runs on Windows."""

    class Worker(SimpleWorker):
        death_penalty_class = TimerDeathPenalty

    return lambda: Worker([get_queue()], connection=get_redis()).work(burst=True)


@pytest.fixture
def connect_bank(run_worker):
    def connect(client: TestClient, name: str = "Sample Bank") -> str:
        body = {"public_token": "sample", "institution_name": name}
        response = client.post("/api/connections", json=body)
        assert response.status_code == 201
        run_worker()
        return response.json()["id"]

    return connect


@pytest.fixture
def add_transactions():
    """Save exact transactions for a user, given as (date, name, amount, category, extras)."""

    def add(email: str, *rows: tuple) -> None:
        with system_session() as db:
            user_id = db.scalar(select(User.id).where(User.email == email))
            connection = BankConnection(
                id=uuid.uuid4(),
                user_id=user_id,
                provider=PLAID,
                provider_item_id=str(uuid.uuid4()),
                access_token_encrypted=b"",
                institution_name="Test Bank",
                status="ok",
            )
            db.add(connection)
            db.flush()
            account = Account(
                id=uuid.uuid4(),
                user_id=user_id,
                connection_id=connection.id,
                provider_account_id=str(uuid.uuid4()),
                bank_name="Checking",
                type="depository",
            )
            db.add(account)
            db.flush()
            for date, name, amount, category, *extras in rows:
                values = {"currency": "USD", "pending": False} | (extras[0] if extras else {})
                db.add(
                    Transaction(
                        user_id=user_id,
                        account_id=account.id,
                        provider_transaction_id=str(uuid.uuid4()),
                        date=dt.date.fromisoformat(date),
                        name=name,
                        amount=Decimal(amount),
                        category=category,
                        **values,
                    )
                )

    return add
