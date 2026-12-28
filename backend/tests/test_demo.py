import datetime as dt

from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.db import system_session
from app.jobs import delete_old_demos_job
from app.main import app
from app.models import User


def try_demo() -> TestClient:
    client = TestClient(app)
    response = client.post("/api/auth/demo")
    assert response.status_code == 201
    assert response.json()["demo"]
    return client


def test_a_demo_account_opens_with_a_synced_bank_and_budgets(run_worker):
    client = try_demo()
    run_worker()
    [connection] = client.get("/api/connections").json()["connections"]
    assert (connection["status"], len(connection["accounts"])) == ("ok", 3)
    assert client.get("/api/reports/forecast").json()["months"]
    assert client.get("/api/budgets").json()["budgets"]
    trip, laptop = client.get("/api/goals").json()["goals"]
    assert (trip["reached"], laptop["reached"]) == (False, True)
    assert trip["monthly_needed"]
    assert client.get("/api/auth/me").json()["demo"]


def test_every_visitor_gets_their_own_account():
    first, second = try_demo(), try_demo()
    assert first.get("/api/auth/me").json() != second.get("/api/auth/me").json()


def test_old_demo_accounts_are_deleted_and_real_ones_are_kept(signed_up):
    signed_up("ana@example.com")
    old = try_demo()
    with system_session() as db:
        db.execute(update(User).values(created_at=dt.datetime(2020, 1, 1, tzinfo=dt.UTC)))
    new = try_demo()
    delete_old_demos_job()
    assert old.get("/api/auth/me").json() is None
    assert new.get("/api/auth/me").json()
    with system_session() as db:
        emails = db.scalars(select(User.email)).all()
    assert len(emails) == 2
    assert "ana@example.com" in emails


def test_nobody_can_sign_up_with_a_demo_address():
    body = {"email": "me@demo.invalid", "password": "correct horse battery"}
    assert TestClient(app).post("/api/auth/signup", json=body).status_code == 422


def test_demo_accounts_are_limited_for_each_visitor():
    client = TestClient(app)
    codes = [client.post("/api/auth/demo").status_code for _ in range(11)]
    assert codes == [201] * 10 + [429]
