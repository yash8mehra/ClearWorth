"""Tests run against real Postgres and Redis, because row-level security, upserts and the
queue are what they check. Set TEST_DATABASE_URL and TEST_REDIS_URL to throwaway ones:
both are wiped between tests."""

import os

from cryptography.fernet import Fernet

os.environ |= {
    "DATABASE_URL": os.environ.get(
        "TEST_DATABASE_URL",
        "postgresql+psycopg://postgres:postgres@localhost:5432/clearworth_test",
    ),
    "REDIS_URL": os.environ.get("TEST_REDIS_URL", "redis://localhost:6379/15"),
    "TOKEN_ENCRYPTION_KEYS": Fernet.generate_key().decode(),
    "COOKIE_SECURE": "false",
    "PLAID_CLIENT_ID": "",
    "PLAID_SECRET": "",
}

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from rq import SimpleWorker  # noqa: E402
from rq.timeouts import TimerDeathPenalty  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.db import get_engine, system_session  # noqa: E402
from app.main import app  # noqa: E402
from app.queue import get_queue, get_redis  # noqa: E402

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
    def connect(client: TestClient, name: str = "Demo Bank") -> str:
        body = {"public_token": "demo", "institution_name": name}
        response = client.post("/api/connections", json=body)
        assert response.status_code == 201
        run_worker()
        return response.json()["id"]

    return connect
