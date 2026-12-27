import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import DBAPIError

from app.db import system_session, user_session
from app.models import Budget, User

FOOD = "/api/budgets/FOOD_AND_DRINK"


@pytest.fixture
def ana(signed_up):
    return signed_up("ana@example.com")


def user_id(email: str) -> uuid.UUID:
    with system_session() as db:
        return db.scalar(select(User.id).where(User.email == email))


def test_set_change_and_remove_a_budget(ana):
    assert ana.get("/api/budgets").json()["budgets"] == []
    assert ana.put(FOOD, json={"limit": "400"}).status_code == 204
    assert ana.put(FOOD, json={"limit": "350.50"}).status_code == 204
    assert ana.get("/api/budgets").json()["budgets"] == [
        {"category": "FOOD_AND_DRINK", "limit": "350.50"}
    ]
    assert ana.delete(FOOD).status_code == 204
    assert ana.get("/api/budgets").json()["budgets"] == []


def test_offers_only_spending_categories(ana):
    offered = ana.get("/api/budgets").json()["categories"]
    assert "FOOD_AND_DRINK" in offered
    assert not {"INCOME", "TRANSFER_IN", "TRANSFER_OUT"} & set(offered)


@pytest.mark.parametrize("limit", ["0", "-5", "1.234", "10000000000", "NaN", "lots"])
def test_rejects_limits_that_make_no_sense(ana, limit):
    assert ana.put(FOOD, json={"limit": limit}).status_code == 422


@pytest.mark.parametrize("category", ["INCOME", "TRANSFER_OUT", "MADE_UP"])
def test_rejects_categories_that_are_not_spending(ana, category):
    assert ana.put(f"/api/budgets/{category}", json={"limit": "5"}).status_code == 404


def test_budgets_need_a_login(ana):
    ana.cookies.clear()
    assert ana.get("/api/budgets").status_code == 401
    assert ana.put(FOOD, json={"limit": "5"}).status_code == 401
    assert ana.delete(FOOD).status_code == 401


def test_users_have_separate_budgets(ana, signed_up):
    bo = signed_up("bo@example.com")
    ana.put(FOOD, json={"limit": "400"})
    bo.put(FOOD, json={"limit": "90"})
    bo.delete(FOOD)
    assert bo.get("/api/budgets").json()["budgets"] == []
    assert ana.get("/api/budgets").json()["budgets"][0]["limit"] == "400.00"


def test_database_hides_and_protects_other_users_budgets(ana, signed_up):
    signed_up("bo@example.com").put(FOOD, json={"limit": "90"})
    with user_session(user_id("ana@example.com")) as db:
        assert db.scalar(select(func.count()).select_from(Budget)) == 0
    row = Budget(user_id=user_id("bo@example.com"), category="TRAVEL", monthly_limit=5)
    with (
        pytest.raises(DBAPIError, match="row-level security"),
        user_session(user_id("ana@example.com")) as db,
    ):
        db.add(row)
