import datetime as dt
import uuid
from decimal import Decimal

import pytest
from alembic import command
from cryptography.fernet import Fernet
from sqlalchemy import select

from app import jobs, sync
from app.bank import BankAccount, BankError, BankTransaction, SyncPage
from app.config import get_settings
from app.db import system_session, user_session
from app.matching import rematch
from app.models import BankConnection, Match, Transaction
from app.queue import get_queue
from app.security import decrypt_token, encrypt_token
from tests.sample_bank import SampleBank

ACCOUNT = BankAccount(
    "acc", "Checking", "0001", "depository", "checking", Decimal("100.00"), None, "USD"
)


def transaction(
    item_id: str, amount: str = "5.00", pending: bool = False, was: str | None = None
) -> BankTransaction:
    return BankTransaction(
        item_id, "acc", dt.date(2026, 1, 2), "Coffee", None, Decimal(amount), "USD",
        "FOOD_AND_DRINK", None, pending, was,
    )  # fmt: skip


def page(cursor, upserts=(), removed=(), has_more=False, complete=True) -> SyncPage:
    return SyncPage(cursor, has_more, complete, [ACCOUNT], list(upserts), list(removed))


class ScriptedBank:
    """Plays back a list of (expected cursor, page or error)."""

    def __init__(self, script):
        self.script = list(script)

    def sync_page(self, access_token, cursor):
        expected, result = self.script.pop(0)
        assert cursor == expected
        if callable(result):
            result = result()
        if isinstance(result, Exception):
            raise result
        return result


@pytest.fixture
def connection_id(signed_up, connect_bank):
    """A connection with no data yet, ready for a scripted bank."""
    client = signed_up("ana@example.com")
    created = client.post(
        "/api/connections", json={"public_token": "sample", "institution_name": "Test Bank"}
    )
    get_queue().empty()
    return uuid.UUID(created.json()["id"])


@pytest.fixture
def bank(monkeypatch):
    def use(*script):
        scripted = ScriptedBank(script)
        monkeypatch.setattr(sync, "get_provider", lambda name: scripted)
        return scripted

    return use


def saved() -> dict[str, tuple[Decimal, bool]]:
    with system_session() as db:
        return {
            t.provider_transaction_id: (t.amount, t.pending)
            for t in db.scalars(select(Transaction))
        }


def connection(connection_id) -> BankConnection:
    with system_session() as db:
        return db.get(BankConnection, connection_id)


def test_follows_pages_then_continues_from_the_saved_cursor(connection_id, bank):
    bank(
        (None, page("c1", [transaction("a")], has_more=True)),
        ("c1", page("c2", [transaction("b")])),
    )
    assert sync.sync_connection(connection_id)
    assert saved().keys() == {"a", "b"}

    scripted = bank(("c2", page("c3", [transaction("c")])))
    sync.sync_connection(connection_id)
    assert saved().keys() == {"a", "b", "c"}
    assert scripted.script == []


def test_applies_changes_and_removals(connection_id, bank):
    bank((None, page("c1", [transaction("a"), transaction("p", pending=True)])))
    sync.sync_connection(connection_id)

    # A pending charge posts: the bank removes it and adds a new one, with a tip included.
    bank(("c1", page("c2", [transaction("a", "6.00"), transaction("posted", "7.50")], ["p"])))
    sync.sync_connection(connection_id)
    assert saved() == {"a": (Decimal("6.00"), False), "posted": (Decimal("7.50"), False)}


def test_a_category_fix_follows_a_pending_charge_when_it_posts(connection_id, bank):
    bank((None, page("c1", [transaction("p", pending=True), transaction("a")])))
    sync.sync_connection(connection_id)
    with system_session() as db:
        db.scalar(
            select(Transaction).where(Transaction.provider_transaction_id == "p")
        ).own_category = "TRAVEL"

    # The new charge and the removal can arrive on different pages of one sync.
    bank(
        ("c1", page("c2", removed=["p"], has_more=True)),
        ("c2", page("c3", [transaction("posted", "7.50", was="p")])),
    )
    sync.sync_connection(connection_id)
    with system_session() as db:
        rows = db.scalars(select(Transaction)).all()
        assert {t.provider_transaction_id: t.own_category for t in rows} == {
            "a": None,
            "posted": "TRAVEL",
        }


@pytest.mark.parametrize(
    ("posted", "kept"), [("5.00", ["confirmed"]), ("6.00", [])], ids=["same", "with a tip"]
)
def test_an_answer_follows_a_pending_charge_when_it_posts(
    connection_id, bank, add_transactions, posted, kept
):
    bank((None, page("c1", [transaction("p", pending=True)])))
    sync.sync_connection(connection_id)
    add_transactions("ana@example.com", ("2026-01-02", "Coffee", "5.00", "FOOD_AND_DRINK"))
    with system_session() as db:
        user_id = db.get(BankConnection, connection_id).user_id
    with user_session(user_id) as db:
        rematch(db, user_id)
        match = db.scalar(select(Match))
        assert match.status == "unsure"
        match.status = "confirmed"

    bank(("c1", page("c2", [transaction("q", posted, was="p")], removed=["p"])))
    sync.sync_connection(connection_id)
    with system_session() as db:
        assert [match.status for match in db.scalars(select(Match))] == kept
        ids = set(db.scalars(select(Transaction.id)))
        assert all({match.first_id, match.second_id} == ids for match in db.scalars(select(Match)))


def test_a_sync_waits_for_other_changes_before_it_locks_any_row(connection_id, bank, monkeypatch):
    """Otherwise a sync and a new category could each hold what the other one needs."""
    order = []
    real_lock, real_save = sync.lock, sync._save
    monkeypatch.setattr(sync, "lock", lambda *args: (order.append("lock"), real_lock(*args)))
    monkeypatch.setattr(sync, "_save", lambda *args: (order.append("save"), real_save(*args)))
    bank((None, page("c1", [transaction("a")])))
    sync.sync_connection(connection_id)
    assert order == ["lock", "save"]


def test_later_pages_win_within_one_sync(connection_id, bank):
    bank(
        (None, page("c1", [transaction("a"), transaction("b")], has_more=True)),
        ("c1", page("c2", [transaction("b", "9.00")], ["a"])),
    )
    sync.sync_connection(connection_id)
    assert saved() == {"b": (Decimal("9.00"), False)}


def test_restarts_when_data_changes_between_pages(connection_id, bank):
    bank(
        (None, page("c1", [transaction("stale")], has_more=True)),
        ("c1", BankError(sync.MUTATED_WHILE_PAGING)),
        (None, page("c9", [transaction("fresh")])),
    )
    sync.sync_connection(connection_id)
    assert saved().keys() == {"fresh"}


def test_drops_its_result_if_another_sync_finished_first(connection_id, bank):
    def overtaken():
        bank((None, page("newer", [transaction("a", "2.00")])))
        sync.sync_connection(connection_id)
        return page("older", [transaction("a", "1.00")])

    bank((None, overtaken))
    sync.sync_connection(connection_id)
    assert saved() == {"a": (Decimal("2.00"), False)}
    assert connection(connection_id).sync_cursor == "newer"


def test_checks_back_while_the_bank_prepares_history(connection_id, bank):
    bank((None, page("", complete=False)))
    jobs.sync_connection_job(str(connection_id))
    assert connection(connection_id).status == "syncing"
    assert connection(connection_id).sync_cursor is None
    assert len(get_queue().scheduled_job_registry) == 1


def test_expired_bank_login_asks_for_reconnection(connection_id, bank):
    bank((None, BankError("ITEM_LOGIN_REQUIRED")))
    jobs.sync_connection_job(str(connection_id))
    assert connection(connection_id).status == "needs_reconnect"


def test_signing_in_again_keeps_the_connection_and_its_transactions(
    signed_up, connect_bank, run_worker, monkeypatch
):
    ana = signed_up("ana@example.com")
    old = uuid.UUID(connect_bank(ana))
    before, token = saved(), decrypt_token(connection(old).access_token_encrypted)
    sync.set_status(old, "needs_reconnect")
    asked = []
    monkeypatch.setattr(
        SampleBank, "create_link_token", lambda _, user, token: asked.append(token) or "link"
    )
    assert ana.post(f"/api/connections/{old}/link-token").json() == {"link_token": "link"}
    assert asked == [token]

    ana.post(f"/api/connections/{old}/sync")
    run_worker()
    [bank] = ana.get("/api/connections").json()["connections"]
    assert (bank["id"], bank["status"]) == (str(old), "ok")
    assert before and before.items() <= saved().items()
    assert decrypt_token(connection(old).access_token_encrypted) == token


def test_temporary_failure_is_retried_by_the_queue(connection_id, bank, run_worker):
    bank((None, BankError("HTTP_503", retryable=True)))
    jobs.enqueue_sync(connection_id)
    run_worker()
    assert connection(connection_id).status == "syncing"
    assert len(get_queue().scheduled_job_registry) == 1


def test_scheduled_run_queues_every_reachable_connection(connection_id):
    jobs.sync_all_job()
    assert len(get_queue()) == 1
    get_queue().empty()
    sync.set_status(connection_id, "needs_reconnect")
    jobs.sync_all_job()
    assert len(get_queue()) == 0


def test_a_sandbox_bank_keeps_its_data_and_can_be_disconnected(
    signed_up, connect_bank, monkeypatch
):
    ana = signed_up("ana@example.com")
    old = connect_bank(ana)
    before = saved()
    with system_session() as db:
        db.get(BankConnection, uuid.UUID(old)).provider = "plaid"
    # Real banks are the only thing Plaid may be asked about now.
    monkeypatch.setattr("app.bank.PlaidProvider", None)

    jobs.sync_all_job()
    assert len(get_queue()) == 0
    assert ana.post(f"/api/connections/{old}/sync").status_code == 409
    assert ana.get("/api/connections").json()["connections"][0]["status"] == "retired"
    assert connection(uuid.UUID(old)).status == "ok"
    assert before and saved() == before

    assert ana.delete(f"/api/connections/{old}").status_code == 204
    assert saved() == {}


def test_bank_token_is_encrypted_and_stays_out_of_the_queue(connection_id):
    row = connection(connection_id)
    assert row.provider_item_id.encode() not in row.access_token_encrypted
    assert decrypt_token(row.access_token_encrypted) == f"access-{row.provider_item_id}"

    jobs.enqueue_sync(connection_id)
    assert get_queue().jobs[0].args == (str(connection_id), 0)


def test_old_tokens_still_decrypt_after_adding_a_new_key(monkeypatch):
    encrypted = encrypt_token("secret")
    old = get_settings().token_encryption_keys.get_secret_value()
    monkeypatch.setenv("TOKEN_ENCRYPTION_KEYS", f"{Fernet.generate_key().decode()},{old}")
    get_settings.cache_clear()
    try:
        assert decrypt_token(encrypted) == "secret"
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_migrations_match_the_models(database):
    command.check(database)
