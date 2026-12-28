"""Deleting an account removes everything, for that person and nobody else."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.bank import BankError
from app.db import system_session
from app.main import app
from app.models import Base
from app.routes import connections
from tests.conftest import PASSWORD


def rows_per_table() -> dict[str, int]:
    with system_session() as db:
        return {
            table.name: db.scalar(text(f"SELECT count(*) FROM {table.name}"))
            for table in Base.metadata.sorted_tables
        }


def fill(client, connect_bank) -> None:
    """Leave a row in every table that belongs to a user."""
    connect_bank(client)
    # One half of a transfer takes no category.
    listed = client.get("/api/transactions").json()["transactions"]
    transaction = next(item for item in listed if item["match"] is None)
    category = {"category": "TRAVEL", "whole_merchant": True}
    change = {"kind": "income", "name": "Job", "start": "2030-01-01", "before": "3", "after": "2"}
    assumptions = {name: None for name in ("balance", "income", "spending", "other")} | {
        name: "0" for name in ("savings_rate", "income_growth", "spending_growth")
    }
    for method, path, body in (
        ("PUT", "/api/budgets/TRAVEL", {"limit": "100"}),
        ("PUT", f"/api/transactions/{transaction['id']}/category", category),
        ("POST", "/api/goals", {"name": "Trip", "target": "100", "saved": "1"}),
        ("POST", "/api/what-if/scenarios", {"name": "New job", "changes": [change]}),
        ("PUT", "/api/what-if/assumptions", assumptions),
    ):
        assert client.request(method, path, json=body).status_code < 300, path


def test_deletes_everything_of_one_person_and_nothing_of_another(signed_up, connect_bank):
    bo = signed_up("bo@example.com")
    fill(bo, connect_bank)
    before = rows_per_table()
    assert all(before.values()), before

    ana = signed_up("ana@example.com")
    fill(ana, connect_bank)
    old_cookie = ana.cookies["clearworth_session"]
    assert ana.post("/api/account/delete", json={"password": PASSWORD}).status_code == 204

    assert rows_per_table() == before
    ana.cookies.set("clearworth_session", old_cookie)
    assert ana.get("/api/auth/me").json() is None
    credentials = {"email": "ana@example.com", "password": PASSWORD}
    assert TestClient(app).post("/api/auth/login", json=credentials).status_code == 401
    assert bo.get("/api/connections").json()["connections"]


def test_needs_the_right_password_and_a_login(signed_up):
    ana = signed_up("ana@example.com")
    for body in ({"password": "not the password"}, {}):
        assert ana.post("/api/account/delete", json=body).status_code == 403
    assert ana.get("/api/auth/me").json()["email"] == "ana@example.com"
    assert TestClient(app).post("/api/account/delete", json={}).status_code == 401


def test_guessing_the_password_is_limited(signed_up):
    ana = signed_up("ana@example.com")
    codes = [ana.post("/api/account/delete", json={"password": "x"}).status_code for _ in range(11)]
    assert codes == [403] * 10 + [429]


def test_a_demo_account_needs_no_password():
    client = TestClient(app)
    client.post("/api/auth/demo")
    assert client.post("/api/account/delete", json={}).status_code == 204
    assert client.get("/api/auth/me").json() is None


@pytest.mark.parametrize(("code", "status"), [("ITEM_NOT_FOUND", 204), ("INTERNAL_ERROR", 502)])
def test_keeps_the_account_when_the_bank_cannot_be_told(
    signed_up, connect_bank, monkeypatch, code, status
):
    ana = signed_up("ana@example.com")
    connect_bank(ana)

    class Bank:
        def remove(self, token: str) -> None:
            raise BankError(code)

    monkeypatch.setattr(connections, "get_provider", lambda name: Bank())
    assert ana.post("/api/account/delete", json={"password": PASSWORD}).status_code == status
    assert (ana.get("/api/auth/me").json() is None) == (status == 204)
