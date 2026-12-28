"""Links sent by email: finishing a sign-up, verifying an address and choosing a new password."""

import logging
import smtplib

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text

from app import mail as app_mail
from app.config import Settings, get_settings
from app.db import system_session
from app.jobs import forget_old_links_job
from app.links import make_reset_link
from app.main import app
from app.models import EmailLink, User
from app.queue import get_queue, get_redis
from app.reset_link import report
from tests.conftest import PASSWORD

ANA = "ana@example.com"
NEW_PASSWORD = "a whole new password"


def post(path: str, client: TestClient | None = None, **body):
    return (client or TestClient(app)).post(f"/api/{path}", json=body)


def log_in(password: str = PASSWORD, email: str = ANA) -> int:
    return post("auth/login", email=email, password=password).status_code


def token_in(message, page: str) -> str:
    start = f"https://clearworth.example/{page}#"
    [line] = [line for line in message.get_content().splitlines() if line.startswith(start)]
    return line.removeprefix(start)


def users() -> int:
    with system_session() as db:
        return db.scalar(select(func.count(User.id)))


@pytest.fixture
def ana(signed_up):
    """Someone who signed up before this copy could send email."""
    return signed_up(ANA)


# Signing up


def test_sign_up_is_finished_from_the_email(mail, run_worker):
    client = TestClient(app)
    response = post("auth/signup", client, email="Ana@Example.com", password=PASSWORD)
    assert (response.status_code, response.json()) == (202, None)
    assert not client.cookies
    assert users() == 0
    assert log_in() == 401

    run_worker()
    [message] = mail.to(ANA)
    assert message["From"] == "ClearWorth <hello@clearworth.example>"
    token = token_in(message, "confirm")
    response = post("auth/confirm", client, token=token)
    assert response.status_code == 204
    # Whoever opens the link may not be who picked the password, so it doesn't log anyone in.
    assert not client.cookies

    assert post("auth/login", client, email=ANA, password=PASSWORD).status_code == 200
    assert client.get("/api/auth/me").json() == {"email": ANA, "email_verified": True}
    assert post("auth/confirm", token=token).status_code == 400


def test_sign_up_looks_the_same_when_the_email_is_taken(ana, mail, run_worker):
    taken = post("auth/signup", email=ANA, password=NEW_PASSWORD)
    free = post("auth/signup", email="bo@example.com", password=NEW_PASSWORD)
    assert (taken.status_code, taken.json()) == (free.status_code, free.json()) == (202, None)
    assert taken.headers == free.headers
    # Logging in afterwards doesn't tell them apart either.
    taken = post("auth/login", email=ANA, password=NEW_PASSWORD)
    free = post("auth/login", email="bo@example.com", password=NEW_PASSWORD)
    assert taken.status_code == free.status_code == 401
    assert taken.json() == free.json()

    run_worker()
    [message] = mail.to(ANA)
    assert "already have an account" in message.get_content()
    assert "#" not in message.get_content()
    assert log_in() == 200
    assert log_in(NEW_PASSWORD) == 401


def test_each_link_keeps_the_password_it_was_asked_for_with(mail, run_worker):
    post("auth/signup", email=ANA, password="somebody else's choice")
    post("auth/signup", email=ANA, password=PASSWORD)
    run_worker()
    links = [token_in(message, "confirm") for message in mail.to(ANA)]
    outcomes = set()
    for link in links:
        outcomes.add(post("auth/confirm", token=link).status_code)
    # The first one that is opened makes the account, and the other one can't change it.
    assert outcomes == {204, 400}
    assert users() == 1


def test_nobody_can_fill_an_inbox(ana, mail):
    codes = [post("auth/signup", email=ANA, password=PASSWORD).status_code for _ in range(6)]
    assert codes == [202] * 5 + [429]
    codes = [post("auth/forgot", email=ANA).status_code for _ in range(6)]
    assert codes == [202] * 5 + [429]
    codes = [post("account/verify-email", ana).status_code for _ in range(6)]
    assert codes == [202] * 5 + [429]


# Accounts from before


def test_an_unverified_account_still_works_and_can_be_verified(ana, mail, run_worker):
    assert log_in() == 200
    assert ana.get("/api/auth/me").json() == {"email": ANA, "email_verified": False}
    assert ana.get("/api/goals").status_code == 200

    assert post("account/verify-email", ana).status_code == 202
    run_worker()
    [message] = mail.to(ANA)
    assert post("auth/confirm", token=token_in(message, "confirm")).status_code == 204
    assert ana.get("/api/auth/me").json() == {"email": ANA, "email_verified": True}


def test_verifying_needs_a_login(mail):
    assert post("account/verify-email").status_code == 401


# Choosing a new password


def test_a_forgotten_password_is_replaced_from_the_email(ana, mail, run_worker):
    assert post("auth/forgot", email="ANA@example.com").status_code == 202
    run_worker()
    [message] = mail.to(ANA)
    token = token_in(message, "reset")
    assert post("auth/reset", token=token, password=NEW_PASSWORD).status_code == 204

    assert (log_in(), log_in(NEW_PASSWORD)) == (401, 200)
    # Whoever was logged in with the old password no longer is.
    assert ana.get("/api/auth/me").json() is None
    assert post("auth/reset", token=token, password=PASSWORD).status_code == 400
    assert log_in(NEW_PASSWORD) == 200


def test_one_new_password_ends_every_other_link(ana, mail, run_worker):
    post("auth/forgot", email=ANA)
    post("auth/forgot", email=ANA)
    run_worker()
    first, second = (token_in(message, "reset") for message in mail.to(ANA))
    assert post("auth/reset", token=second, password=NEW_PASSWORD).status_code == 204
    assert post("auth/reset", token=first, password=PASSWORD).status_code == 400


def test_forgot_looks_the_same_without_an_account(ana, mail, run_worker):
    known = post("auth/forgot", email=ANA)
    unknown = post("auth/forgot", email="bo@example.com")
    assert (known.status_code, known.content) == (unknown.status_code, unknown.content)
    assert known.headers == unknown.headers
    assert get_queue().count == 2
    run_worker()
    assert len(mail.messages) == 1
    assert mail.to("bo@example.com") == []


def test_a_new_password_that_is_too_short_keeps_the_link(ana):
    token = make_reset_link(ANA).split("#")[1]
    response = post("auth/reset", token=token, password="short-one")
    assert response.status_code == 422
    assert "short-one" not in response.text
    assert post("auth/reset", token=token, password=NEW_PASSWORD).status_code == 204


# Links


def test_links_run_out(ana, mail, run_worker):
    post("auth/signup", email="bo@example.com", password=PASSWORD)
    post("auth/forgot", email=ANA)
    run_worker()
    with system_session() as db:
        minutes = {
            link.kind: round((link.expires_at - db.scalar(select(func.now()))).total_seconds() / 60)
            for link in db.scalars(select(EmailLink))
        }
        assert minutes == {"signup": 24 * 60, "reset": 60}
        db.execute(text("UPDATE email_links SET expires_at = now() - interval '1 second'"))
    confirm = token_in(mail.to("bo@example.com")[0], "confirm")
    reset = token_in(mail.to(ANA)[0], "reset")
    assert post("auth/confirm", token=confirm).status_code == 400
    assert post("auth/reset", token=reset, password=NEW_PASSWORD).status_code == 400
    assert log_in() == 200

    forget_old_links_job()
    with system_session() as db:
        assert db.scalar(select(func.count(EmailLink.id))) == 0


def test_a_link_only_does_what_it_is_for(ana, mail, run_worker):
    post("account/verify-email", ana)
    post("auth/forgot", email=ANA)
    run_worker()
    messages = {message["Subject"]: message for message in mail.to(ANA)}
    verify = token_in(messages["Verify your email for ClearWorth"], "confirm")
    reset = token_in(messages["Choose a new ClearWorth password"], "reset")
    assert post("auth/reset", token=verify, password=NEW_PASSWORD).status_code == 400
    assert post("auth/confirm", token=reset).status_code == 400
    assert log_in() == 200


def test_links_are_stored_hashed_and_kept_out_of_the_queue_and_the_log(
    ana, mail, run_worker, caplog
):
    with caplog.at_level(logging.DEBUG):
        post("auth/signup", email="bo@example.com", password=PASSWORD)
        post("auth/forgot", email=ANA)
        run_worker()
    token = token_in(mail.to(ANA)[0], "reset")
    with system_session() as db:
        stored = " ".join(db.scalars(text("SELECT email_links::text FROM email_links")))
    assert token not in stored
    assert PASSWORD not in stored
    kept = b" ".join(
        str(get_redis().hgetall(key)).encode() for key in get_redis().keys("rq:job:*")
    ).decode()
    for private in (token, ANA, "bo@example.com"):
        assert private not in kept
        assert private not in caplog.text


# Sending


def test_a_failed_email_is_tried_again_and_names_nobody(ana, mail, run_worker, monkeypatch, caplog):
    def refuse(*_, **__):
        raise smtplib.SMTPRecipientsRefused({ANA: (550, b"no such person")})

    with monkeypatch.context() as patch, caplog.at_level(logging.DEBUG):
        patch.setattr(smtplib.SMTP, "send_message", refuse)
        post("auth/forgot", email=ANA)
        [job] = get_queue().jobs
        run_worker()
    assert job.get_status(refresh=True) == "scheduled"
    assert "SMTPRecipientsRefused" in caplog.text
    assert ANA not in caplog.text

    get_queue().enqueue_job(job)
    run_worker()
    token = token_in(mail.to(ANA)[0], "reset")
    assert post("auth/reset", token=token, password=NEW_PASSWORD).status_code == 204


@pytest.mark.parametrize(
    ("security", "expected"),
    [("starttls", ["SMTP", "starttls", "login", "send"]), ("tls", ["SMTP_SSL", "login", "send"])],
)
def test_the_password_only_goes_over_an_encrypted_connection(monkeypatch, security, expected):
    steps = []

    class Server:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def starttls(self, context):
            assert context.check_hostname
            steps.append("starttls")

        def login(self, username, password):
            assert (username, password) == ("me", "secret")
            steps.append("login")

        def send_message(self, message):
            steps.append("send")

    def connect(name):
        def start(host, port, timeout, context=None):
            assert name == "SMTP" or context.check_hostname
            steps.append(name)
            return Server()

        return start

    settings = get_settings().model_copy(
        update=dict(
            smtp_host="smtp.example",
            smtp_security=security,
            smtp_username="me",
            smtp_password=Settings.model_fields["smtp_password"].annotation("secret"),
            mail_from="hello@clearworth.example",
        )
    )
    monkeypatch.setattr(app_mail, "get_settings", lambda: settings)
    monkeypatch.setattr(smtplib, "SMTP", connect("SMTP"))
    monkeypatch.setattr(smtplib, "SMTP_SSL", connect("SMTP_SSL"))
    app_mail.send(ANA, "Hello", "Text")
    assert steps == expected


@pytest.mark.parametrize(
    "extra",
    [
        {"smtp_host": "smtp.example"},
        {"smtp_host": "smtp.example", "mail_from": "a@b.example", "smtp_username": "me",
         "smtp_password": "secret", "smtp_security": "none"},
    ],
)  # fmt: skip
def test_half_an_email_setup_is_refused(extra):
    with pytest.raises(ValueError, match="MAIL_FROM|SMTP_SECURITY"):
        Settings(**extra)


# A copy without an email service


def test_without_email_everything_else_still_works(ana):
    assert ana.get("/api/auth/me").json() == {"email": ANA, "email_verified": None}
    assert log_in() == 200
    for response in (post("auth/forgot", email=ANA), post("account/verify-email", ana)):
        assert response.status_code == 503
        assert "can't send email" in response.json()["detail"]
    assert get_queue().count == 0


def test_whoever_runs_the_copy_can_make_a_reset_link(ana):
    assert report("bo@example.com") == "No account uses bo@example.com."
    line = report("Ana@Example.com").splitlines()[-1]
    assert line.startswith("http://localhost:8080/reset#")
    token = line.split("#")[1]
    assert post("auth/reset", token=token, password=NEW_PASSWORD).status_code == 204
    assert log_in(NEW_PASSWORD) == 200
