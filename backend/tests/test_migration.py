"""Accounts and transactions from before 0006 stay as they were."""

from alembic import command
from sqlalchemy import text

from app.db import system_session

EVERYTHING = "SELECT a.name, a.type, t.name, t.amount, t.date FROM transactions t JOIN accounts a ON a.id = t.account_id ORDER BY t.id"  # noqa: E501


def test_existing_accounts_become_personal_and_lose_nothing(database, signed_up, connect_bank):
    ana = signed_up("ana@example.com")
    connect_bank(ana)
    summary = ana.get("/api/reports/summary").json()
    with system_session() as db:
        before = db.execute(text(EVERYTHING)).all()
    assert len(before) > 100
    command.downgrade(database, "0005")
    try:
        with system_session() as db:
            assert db.execute(text(EVERYTHING)).all() == before
    finally:
        command.upgrade(database, "head")
    with system_session() as db:
        assert db.execute(text(EVERYTHING)).all() == before
        assert db.scalars(text("SELECT DISTINCT purpose FROM accounts")).all() == ["personal"]
    after = ana.get("/api/reports/summary").json()
    for old, new in zip(summary["months"], after["months"], strict=True):
        assert (old["income"], old["spending"]) == (new["income"], new["spending"])
