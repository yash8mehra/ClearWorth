"""Deleting an account removes everything, for that person and nobody else."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.bank import BankError
from app.db import system_session
from app.links import make_reset_link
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
    email = client.get("/api/auth/me").json()["email"]
    assert make_reset_link(email)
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


NEW_PASSWORD = "a whole new password"


def log_in(password: str) -> int:
    body = {"email": "ana@example.com", "password": password}
    return TestClient(app).post("/api/auth/login", json=body).status_code


def test_changing_the_password_ends_every_other_login(signed_up):
    ana = signed_up("ana@example.com")
    bo = signed_up("bo@example.com")
    elsewhere = TestClient(app)
    credentials = {"email": "ana@example.com", "password": PASSWORD}
    assert elsewhere.post("/api/auth/login", json=credentials).status_code == 200
    link = make_reset_link("ana@example.com")

    body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    assert ana.post("/api/account/password", json=body).status_code == 204

    assert (log_in(PASSWORD), log_in(NEW_PASSWORD)) == (401, 200)
    assert ana.get("/api/auth/me").json()["email"] == "ana@example.com"
    assert elsewhere.get("/api/auth/me").json() is None
    assert bo.get("/api/auth/me").json()["email"] == "bo@example.com"
    # A link to choose a password from before the change is dead too.
    body = {"token": link.split("#")[1], "password": "somebody else's choice"}
    assert ana.post("/api/auth/reset", json=body).status_code == 400


def test_changing_the_password_needs_the_current_one(signed_up):
    ana = signed_up("ana@example.com")
    body = {"current_password": "not my password", "new_password": NEW_PASSWORD}
    codes = [ana.post("/api/account/password", json=body).status_code for _ in range(11)]
    assert codes == [403] * 10 + [429]
    assert log_in(PASSWORD) == 200
    assert TestClient(app).post("/api/account/password", json=body).status_code == 401


def test_a_new_password_that_is_too_short_is_refused(signed_up):
    ana = signed_up("ana@example.com")
    body = {"current_password": PASSWORD, "new_password": "short-one"}
    response = ana.post("/api/account/password", json=body)
    assert response.status_code == 422
    assert "short-one" not in response.text
    assert log_in(PASSWORD) == 200
