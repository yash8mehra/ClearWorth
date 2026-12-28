import datetime as dt
import json
import uuid
from decimal import Decimal

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.exc import DBAPIError

from app.db import system_session, user_session
from app.goals import months_until, progress
from app.models import Account, Goal, User
from app.routes.goals import MOST_GOALS

TODAY = dt.date(2026, 3, 20)


@pytest.fixture
def ana(signed_up):
    return signed_up("ana@example.com")


@pytest.fixture(autouse=True)
def today(monkeypatch):
    monkeypatch.setattr("app.routes.reports.server_today", lambda: TODAY)


def user_id(email: str) -> uuid.UUID:
    with system_session() as db:
        return db.scalar(select(User.id).where(User.email == email))


def add(client, **changes) -> dict:
    response = client.post("/api/goals", json={"name": "Trip", "target": "1000"} | changes)
    assert response.status_code == 201, response.text
    return response.json()


def goals(client) -> list[dict]:
    return client.get("/api/goals").json()["goals"]


def choices(client) -> dict[str, dict]:
    return {item["name"]: item for item in client.get("/api/goals").json()["accounts"]}


@pytest.mark.parametrize(
    ("date", "months"),
    [
        ("2026-03-21", 1),
        ("2026-04-20", 1),
        ("2026-04-21", 2),
        ("2026-06-01", 3),
        ("2027-03-20", 12),
    ],
)
def test_counts_a_started_month_as_a_whole_one(date, months):
    assert months_until(dt.date.fromisoformat(date), TODAY) == months


def test_monthly_amount_always_reaches_the_target():
    now = progress(Decimal("1000"), Decimal("0"), dt.date(2026, 6, 20), TODAY)
    assert now.monthly_needed == Decimal("333.34")
    assert now.monthly_needed * 3 >= 1000


@pytest.mark.parametrize("date", [None, TODAY, dt.date(2026, 1, 1)])
def test_no_monthly_amount_without_time_left(date):
    now = progress(Decimal("1000"), Decimal("10"), date, TODAY)
    assert (now.left, now.reached, now.monthly_needed) == (990, False, None)


def test_add_change_and_delete_a_goal(ana):
    assert ana.get("/api/goals").json() == {"goals": [], "accounts": []}
    goal = add(ana, name="  Trip  ", saved="250.50", target_date="2026-06-20")
    assert goal == {
        "id": goal["id"],
        "name": "Trip",
        "target": "1000.00",
        "saved": "250.50",
        "left": "749.50",
        "reached": False,
        "monthly_needed": "249.84",
        "currency": None,
        "target_date": "2026-06-20",
        "account": None,
    }
    assert goals(ana) == [goal]

    body = {"name": "Long trip", "target": "2000", "saved": "300", "target_date": None}
    changed = ana.put(f"/api/goals/{goal['id']}", json=body).json()
    assert (changed["name"], changed["left"], changed["monthly_needed"]) == (
        "Long trip",
        "1700.00",
        None,
    )
    assert goals(ana) == [changed]

    assert ana.delete(f"/api/goals/{goal['id']}").status_code == 204
    assert goals(ana) == []
    assert ana.delete(f"/api/goals/{goal['id']}").status_code == 404
    assert ana.put(f"/api/goals/{goal['id']}", json=body).status_code == 404


def test_a_goal_is_reached_at_its_target_and_past_it(ana):
    assert not add(ana, saved="999.99")["reached"]
    assert add(ana, saved="1000")["reached"]
    past = add(ana, saved="1200", target_date="2026-06-20")
    assert (past["reached"], past["left"], past["monthly_needed"]) == (True, "0.00", None)


def test_open_goals_come_first_by_date(ana):
    add(ana, name="No date")
    add(ana, name="Reached", saved="1000", target_date="2026-04-01")
    add(ana, name="Later", target_date="2027-04-01")
    add(ana, name="Soon", target_date="2026-04-01")
    assert [goal["name"] for goal in goals(ana)] == ["Soon", "Later", "No date", "Reached"]


@pytest.mark.parametrize(
    "changes",
    [
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 61},
        {"name": "a\u0000b"},
        {"name": "\ud800"},
        {"target": "0"},
        {"target": "-5"},
        {"target": "1.234"},
        {"target": "10000000"},
        {"target": "NaN"},
        {"target": "Infinity"},
        {"saved": "-1"},
        {"saved": "0.001"},
        {"target_date": "2026-03-20"},
        {"target_date": "2020-01-01"},
        {"target_date": "2026-02-30"},
        {"target_date": "2200-01-01"},
        {"account_id": str(uuid.uuid4())},
    ],
)
def test_rejects_goals_that_make_no_sense(ana, changes):
    response = ana.post(
        "/api/goals",
        # Plain JSON, because httpx refuses to encode half of a character pair itself.
        content=json.dumps({"name": "Trip", "target": "1000"} | changes),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 422
    assert goals(ana) == []


def test_a_goal_whose_date_has_passed_can_still_be_changed(ana):
    goal = add(ana, target_date="2026-06-20")
    with system_session() as db:
        db.execute(update(Goal).values(target_date=dt.date(2026, 1, 1)))
    path = f"/api/goals/{goal['id']}"
    body = {"name": "Trip", "target": "1000", "saved": "40"}
    assert ana.put(path, json=body | {"target_date": "2026-01-01"}).json()["saved"] == "40.00"
    # Another date in the past is still a mistake.
    assert ana.put(path, json=body | {"target_date": "2026-01-02"}).status_code == 422


def test_follows_the_balance_of_an_account(ana, connect_bank):
    connect_bank(ana)
    savings = choices(ana)["Rainy Day Savings"]
    goal = add(ana, target="1000000", saved="5", account_id=savings["id"])
    assert goal["saved"] == savings["balance"]
    assert goal["account"]["name"] == "Rainy Day Savings"
    assert goal["currency"] == "USD"

    with system_session() as db:
        db.execute(update(Account).values(current_balance=Decimal("123.45")))
    assert goals(ana)[0]["saved"] == "123.45"
    with system_session() as db:
        db.execute(update(Account).values(current_balance=Decimal("-20")))
    assert (goals(ana)[0]["saved"], goals(ana)[0]["left"]) == ("0.00", "1000000.00")


def test_only_one_goal_can_follow_an_account(ana, connect_bank):
    connect_bank(ana)
    savings = choices(ana)["Rainy Day Savings"]["id"]
    first = add(ana, account_id=savings)
    assert choices(ana)["Rainy Day Savings"]["goal_id"] == first["id"]
    second = add(ana, name="Second")
    body = {"name": "Second", "target": "1000", "account_id": savings}
    assert ana.post("/api/goals", json=body).status_code == 409
    assert ana.put(f"/api/goals/{second['id']}", json=body).status_code == 409
    # Saving the same goal again isn't a clash with itself.
    assert ana.put(f"/api/goals/{first['id']}", json=body).status_code == 200


def test_cards_cannot_be_followed(ana, connect_bank):
    connect_bank(ana)
    assert set(choices(ana)) == {"Everyday Checking", "Rainy Day Savings"}
    with system_session() as db:
        card = db.scalar(select(Account.id).where(Account.type == "credit"))
    body = {"name": "Trip", "target": "1000", "account_id": str(card)}
    assert ana.post("/api/goals", json=body).status_code == 422


def test_a_goal_outlives_its_bank_and_keeps_the_last_balance(ana, connect_bank):
    connection = connect_bank(ana)
    savings = choices(ana)["Rainy Day Savings"]
    add(ana, target="1000000", account_id=savings["id"], target_date="2026-06-20")
    with system_session() as db:
        db.execute(update(Account).values(current_balance=Decimal("777.00")))
    assert ana.delete(f"/api/connections/{connection}").status_code == 204
    [goal] = goals(ana)
    assert (goal["saved"], goal["account"], goal["currency"]) == ("777.00", None, "USD")


def test_users_cannot_reach_each_others_goals_or_accounts(ana, signed_up, connect_bank):
    bo = signed_up("bo@example.com")
    connect_bank(bo)
    goal = add(bo, name="Bo's goal")
    path = f"/api/goals/{goal['id']}"
    assert ana.put(path, json={"name": "Mine", "target": "1"}).status_code == 404
    assert ana.delete(path).status_code == 404
    assert goals(ana) == [] and choices(ana) == {}
    account = choices(bo)["Rainy Day Savings"]["id"]
    body = {"name": "Trip", "target": "1000", "account_id": account}
    assert ana.post("/api/goals", json=body).status_code == 422
    assert goals(bo) == [goal]


def test_database_hides_and_protects_other_users_goals(ana, signed_up):
    add(signed_up("bo@example.com"))
    ana_id, bo_id = user_id("ana@example.com"), user_id("bo@example.com")
    with user_session(ana_id) as db:
        assert db.scalar(select(func.count()).select_from(Goal)) == 0
    row = Goal(user_id=bo_id, name="Planted", target=5, saved=0)
    with pytest.raises(DBAPIError, match="row-level security"), user_session(ana_id) as db:
        db.add(row)


def test_goals_need_a_login(ana):
    ana.cookies.clear()
    path = f"/api/goals/{uuid.uuid4()}"
    body = {"name": "Trip", "target": "1000"}
    assert ana.get("/api/goals").status_code == 401
    assert ana.post("/api/goals", json=body).status_code == 401
    assert ana.put(path, json=body).status_code == 401
    assert ana.delete(path).status_code == 401


def test_the_number_of_goals_is_limited(ana):
    for _ in range(MOST_GOALS):
        add(ana)
    response = ana.post("/api/goals", json={"name": "Trip", "target": "1"})
    assert response.status_code == 409
    assert len(goals(ana)) == MOST_GOALS
