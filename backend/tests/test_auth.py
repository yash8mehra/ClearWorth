from fastapi.testclient import TestClient
from sqlalchemy import select, text

from app.config import get_settings
from app.db import system_session
from app.main import app
from app.models import AuthSession, User
from tests.conftest import PASSWORD


def test_signup_starts_a_session(signed_up):
    client = signed_up("Ana@Example.com")
    assert client.get("/api/auth/me").json() == {"email": "ana@example.com", "demo": False}


def test_password_and_session_token_are_stored_hashed(signed_up):
    client = signed_up("ana@example.com")
    cookie = client.cookies["clearworth_session"]
    with system_session() as db:
        assert db.scalar(select(User.password_hash)).startswith("$argon2id$")
        assert cookie.encode() not in db.scalar(select(AuthSession.token_hash))


def test_session_cookie_is_hidden_from_scripts():
    response = TestClient(app).post(
        "/api/auth/signup", json={"email": "ana@example.com", "password": PASSWORD}
    )
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie
    assert "samesite=lax" in cookie


def test_duplicate_email_is_rejected(signed_up):
    signed_up("ana@example.com")
    response = TestClient(app).post(
        "/api/auth/signup", json={"email": "ANA@example.com", "password": PASSWORD}
    )
    assert response.status_code == 409


def test_login_and_logout(signed_up):
    signed_up("ana@example.com")
    client = TestClient(app)
    credentials = {"email": "ana@example.com", "password": PASSWORD}
    assert client.post("/api/auth/login", json=credentials).status_code == 200
    old_cookie = client.cookies["clearworth_session"]

    assert client.post("/api/auth/logout").status_code == 204
    # The old cookie must be dead on the server too, not just cleared in the browser.
    client.cookies.set("clearworth_session", old_cookie)
    assert client.get("/api/auth/me").json() is None


def test_wrong_password_and_unknown_email_look_the_same(signed_up):
    signed_up("ana@example.com")
    client = TestClient(app)
    wrong = client.post("/api/auth/login", json={"email": "ana@example.com", "password": "x"})
    unknown = client.post("/api/auth/login", json={"email": "bo@example.com", "password": "x"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_expired_session_is_rejected(signed_up):
    client = signed_up("ana@example.com")
    with system_session() as db:
        db.execute(text("UPDATE auth_sessions SET expires_at = now() - interval '1 second'"))
    assert client.get("/api/auth/me").json() is None


def test_repeated_logins_are_limited(signed_up):
    signed_up("ana@example.com")
    client = TestClient(app)
    body = {"email": "ana@example.com", "password": "wrong"}
    codes = [client.post("/api/auth/login", json=body).status_code for _ in range(11)]
    assert codes == [401] * 10 + [429]


def test_every_data_route_needs_a_session():
    client = TestClient(app)
    some_id = "00000000-0000-0000-0000-000000000000"
    assert client.get("/api/connections").status_code == 401
    assert client.post("/api/connections/link-token").status_code == 401
    assert client.post(f"/api/connections/{some_id}/sync").status_code == 401
    assert client.delete(f"/api/connections/{some_id}").status_code == 401
    assert client.get("/api/transactions").status_code == 401


def test_sign_up_can_be_closed_while_demos_stay_open(monkeypatch):
    monkeypatch.setattr(get_settings(), "signups_open", False, raising=False)
    client = TestClient(app)
    body = {"email": "ana@example.com", "password": "correct horse battery"}
    response = client.post("/api/auth/signup", json=body)
    assert (response.status_code, response.cookies.get("clearworth_session")) == (403, None)
    assert client.post("/api/auth/demo").status_code == 201
