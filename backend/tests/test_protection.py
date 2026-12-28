"""Protections that apply to every route."""

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.db import system_session
from app.main import app
from app.routes.connections import MOST_CONNECTIONS, SYNCS_PER_HOUR
from app.security import hash_password, verify_password

CREDENTIALS = {"email": "ana@example.com", "password": "correct horse battery"}


@pytest.fixture
def ana(signed_up):
    return signed_up("ana@example.com")


@pytest.mark.parametrize(
    "headers",
    [
        {"Sec-Fetch-Site": "cross-site"},
        {"Sec-Fetch-Site": "same-site"},
        {"Origin": "https://evil.example"},
        {"Origin": "null"},
        {"Origin": "http://[bad"},
    ],
)
def test_other_websites_cannot_send_changes(headers):
    client = TestClient(app)
    for path in ("/api/auth/demo", "/api/auth/signup", "/api/auth/logout"):
        response = client.post(path, json=CREDENTIALS, headers=headers)
        assert response.status_code == 403
    assert not client.cookies


@pytest.mark.parametrize(
    "headers",
    [{"Sec-Fetch-Site": "same-origin"}, {"Origin": "http://testserver:8080"}, {}],
)
def test_the_website_itself_can_send_changes(headers):
    response = TestClient(app).post("/api/auth/signup", json=CREDENTIALS, headers=headers)
    assert response.status_code == 201


def test_links_from_other_websites_still_open(ana):
    response = ana.get("/api/auth/me", headers={"Sec-Fetch-Site": "cross-site"})
    assert response.json()["email"] == "ana@example.com"


def test_answers_are_never_cached(ana):
    for path in ("/api/auth/me", "/api/transactions", "/api/transactions/export", "/api/goals"):
        assert ana.get(path).headers["cache-control"] == "no-store"


def test_api_documentation_is_off():
    for path in ("/api/docs", "/api/openapi.json", "/docs", "/redoc", "/openapi.json"):
        assert TestClient(app).get(path).status_code == 404


def test_failed_queries_do_not_log_their_values():
    with pytest.raises(DBAPIError) as caught, system_session() as db:
        db.execute(text("SELECT 1 / 0 WHERE :name <> ''"), {"name": "Harvest Market"})
    assert "Harvest Market" not in str(caught.value)


def test_null_characters_are_refused_instead_of_crashing(ana):
    for name in ("search", "category"):
        assert ana.get("/api/transactions", params={name: "a\x00"}).status_code == 422
        assert ana.get("/api/transactions/export", params={name: "a\x00"}).status_code == 422
    body = {"public_token": "demo", "institution_name": "Bank\x00"}
    assert ana.post("/api/connections", json=body).status_code == 422


def test_a_refused_password_is_not_repeated():
    body = {"email": "ana@example.com", "password": "short-one"}
    response = TestClient(app).post("/api/auth/signup", json=body)
    assert response.status_code == 422
    assert "at least 10 characters" in response.json()["detail"][0]["msg"]
    assert "short-one" not in response.text


def test_the_number_of_banks_is_limited(ana):
    body = {"public_token": "demo", "institution_name": "Demo Bank"}
    codes = [
        ana.post("/api/connections", json=body).status_code for _ in range(MOST_CONNECTIONS + 1)
    ]
    assert codes == [201] * MOST_CONNECTIONS + [409]


def test_refreshing_is_limited(ana, connect_bank):
    connection = connect_bank(ana)
    codes = [
        ana.post(f"/api/connections/{connection}/sync").status_code
        for _ in range(SYNCS_PER_HOUR + 1)
    ]
    assert codes == [202] * SYNCS_PER_HOUR + [429]


def test_a_sync_logs_no_bank_data(ana, connect_bank, caplog):
    with caplog.at_level(logging.DEBUG):
        connect_bank(ana)
    for private in ("Harvest Market", "Payroll", "access-demo", "ana@example.com"):
        assert private not in caplog.text


def test_many_logins_at_once_do_not_use_up_the_memory(monkeypatch):
    """Each password check takes 64 MB while it runs, so only a few may run together."""
    lock = threading.Lock()
    running = most = 0

    def slow(*_):
        nonlocal running, most
        with lock:
            running += 1
            most = max(most, running)
        time.sleep(0.02)
        with lock:
            running -= 1

    monkeypatch.setattr("argon2.PasswordHasher.verify", slow)
    monkeypatch.setattr("argon2.PasswordHasher.hash", slow)
    with ThreadPoolExecutor(20) as pool:
        for _ in range(10):
            pool.submit(verify_password, "hash", "password")
            pool.submit(hash_password, "password")
    assert 1 < most <= 4
