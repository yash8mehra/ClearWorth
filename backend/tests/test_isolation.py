"""One user must never reach another user's data, even through a query with no filter."""

import uuid

import pytest
from sqlalchemy import func, select, text, update
from sqlalchemy.exc import DBAPIError

from app.db import system_session, user_session
from app.models import Account, BankConnection, Match, Transaction, User


def user_id(email: str) -> uuid.UUID:
    with system_session() as db:
        return db.scalar(select(User.id).where(User.email == email))


@pytest.fixture
def two_users(signed_up, connect_bank):
    ana, bo = signed_up("ana@example.com"), signed_up("bo@example.com")
    connect_bank(ana, "Ana's bank")
    connect_bank(bo, "Bo's bank")
    return ana, bo


def test_api_returns_only_your_own_data(two_users):
    ana, bo = two_users
    names = [c["institution_name"] for c in ana.get("/api/connections").json()["connections"]]
    assert names == ["Ana's bank"]

    bo_account = bo.get("/api/connections").json()["connections"][0]["accounts"][0]["id"]
    response = ana.get("/api/transactions", params={"account_id": bo_account})
    assert response.json()["transactions"] == []


def test_api_cannot_change_someone_elses_connection(two_users):
    ana, bo = two_users
    bo_connection = bo.get("/api/connections").json()["connections"][0]["id"]
    assert ana.post(f"/api/connections/{bo_connection}/sync").status_code == 404
    assert ana.post(f"/api/connections/{bo_connection}/link-token").status_code == 404
    assert ana.delete(f"/api/connections/{bo_connection}").status_code == 404
    assert len(bo.get("/api/connections").json()["connections"]) == 1


@pytest.mark.parametrize("model", [BankConnection, Account, Transaction, Match])
def test_database_hides_other_users_rows_from_unfiltered_queries(two_users, model):
    ana = user_id("ana@example.com")
    with system_session() as db:
        assert len(set(db.scalars(select(model.user_id)))) == 2
    with user_session(ana) as db:
        assert set(db.scalars(select(model.user_id))) == {ana}


def test_database_blocks_writes_to_other_users_rows(two_users):
    ana, bo = user_id("ana@example.com"), user_id("bo@example.com")
    with user_session(ana) as db:
        db.execute(update(BankConnection).values(institution_name="Changed"))
    with system_session() as db:
        name = select(BankConnection.institution_name).where(BankConnection.user_id == bo)
        assert db.scalar(name) == "Bo's bank"

    with pytest.raises(DBAPIError, match="row-level security"), user_session(ana) as db:
        db.execute(update(BankConnection).values(user_id=bo))


def test_restricted_role_without_a_user_sees_nothing(two_users):
    with system_session() as db:
        db.execute(text("SET LOCAL ROLE clearworth_app"))
        assert db.scalar(select(func.count()).select_from(Transaction)) == 0


def test_restriction_does_not_leak_to_the_next_transaction(two_users):
    with user_session(user_id("ana@example.com")):
        pass
    with system_session() as db:
        assert db.scalar(select(func.count(BankConnection.id))) == 2
