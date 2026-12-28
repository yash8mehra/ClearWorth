import json
import uuid

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError

from app.db import system_session, user_session
from app.models import Base, PlanAssumptions, Scenario, User
from app.routes.what_if import MOST_CHANGES, MOST_SCENARIOS

LOAN = {
    "kind": "loan",
    "name": "Car",
    "start": "2026-02-01",
    "price": "30000",
    "down": "3000",
    "apr": "6.125",
    "months": 60,
    "payment": None,
    "running": "150",
}
INCOME = {
    "kind": "income",
    "name": "New job",
    "start": "2026-03-01",
    "before": "3680.00",
    "after": "3400.50",
}
MONEY = {
    "kind": "money",
    "name": "Gym",
    "start": "2026-03-01",
    "direction": "out",
    "amount": "40",
    "repeat": "month",
    "end": None,
}
DEFAULTS = {
    "balance": None,
    "income": None,
    "spending": None,
    "other": None,
    "savings_rate": "0",
    "income_growth": "0",
    "spending_growth": "0",
}
PATH = "/api/what-if/scenarios"
ASSUMPTIONS = "/api/what-if/assumptions"


@pytest.fixture
def ana(signed_up):
    return signed_up("ana@example.com")


def add(client, *changes, name="Plan") -> dict:
    response = client.post(PATH, json={"name": name, "changes": changes or [LOAN]})
    assert response.status_code == 201, response.text
    return response.json()


def scenarios(client) -> list[dict]:
    return client.get("/api/what-if").json()["scenarios"]


def user_id(email: str) -> uuid.UUID:
    with system_session() as db:
        return db.scalar(select(User.id).where(User.email == email))


def test_add_change_and_delete_a_scenario(ana):
    assert ana.get("/api/what-if").json() == {"scenarios": [], "assumptions": DEFAULTS}
    first = add(ana, LOAN, INCOME, MONEY, name="  Car and job ")
    assert first == {"id": first["id"], "name": "Car and job", "changes": [LOAN, INCOME, MONEY]}
    second = add(ana, INCOME, name="Job")
    assert scenarios(ana) == [first, second]

    path = f"{PATH}/{first['id']}"
    body = {"name": "Only the gym", "changes": [MONEY | {"amount": "1E+2"}]}
    changed = ana.put(path, json=body).json()
    assert changed["changes"] == [MONEY | {"amount": "100"}]
    assert scenarios(ana) == [changed, second]

    assert ana.delete(path).status_code == 204
    assert scenarios(ana) == [second]
    assert ana.delete(path).status_code == 404
    assert ana.put(path, json=body).status_code == 404


@pytest.mark.parametrize(
    "change",
    [
        LOAN | {"price": "-1"},
        LOAN | {"price": "10000000"},
        LOAN | {"price": "NaN"},
        LOAN | {"apr": "100.1"},
        LOAN | {"apr": "-1"},
        LOAN | {"apr": "Infinity"},
        LOAN | {"months": 0},
        LOAN | {"months": 481},
        LOAN | {"months": 1.5},
        LOAN | {"payment": "0.001"},
        LOAN | {"name": " "},
        LOAN | {"name": "x" * 61},
        LOAN | {"name": "a\u0000b"},
        LOAN | {"name": "\ud800"},
        LOAN | {"start": "2026-02-30"},
        LOAN | {"start": "1999-12-31"},
        LOAN | {"start": "2200-01-01"},
        LOAN | {"start": None},
        LOAN | {"extra": "x" * 1000},
        INCOME | {"after": "-1"},
        INCOME | {"after": None},
        MONEY | {"direction": "sideways"},
        MONEY | {"repeat": "daily"},
        MONEY | {"end": "soon"},
        MONEY | {"kind": "other"},
        "car",
    ],
)
def test_rejects_changes_that_make_no_sense(ana, change):
    response = ana.post(
        PATH,
        # Plain JSON, because httpx refuses to encode half of a character pair itself.
        content=json.dumps({"name": "Plan", "changes": [change]}),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 422
    assert scenarios(ana) == []


def test_the_number_of_changes_and_scenarios_is_limited(ana):
    for count, status in ((0, 422), (MOST_CHANGES + 1, 422), (MOST_CHANGES, 201)):
        body = {"name": "Plan", "changes": [MONEY] * count}
        assert ana.post(PATH, json=body).status_code == status
    for _ in range(MOST_SCENARIOS - 1):
        add(ana)
    assert ana.post(PATH, json={"name": "Plan", "changes": [LOAN]}).status_code == 409
    assert len(scenarios(ana)) == MOST_SCENARIOS


def test_assumptions_are_kept_until_they_are_cleared(ana):
    values = DEFAULTS | {"balance": "-20.50", "income": "3000.00", "savings_rate": "4.250"}
    assert ana.put(ASSUMPTIONS, json=values).status_code == 204
    saved = ana.get("/api/what-if").json()["assumptions"]
    assert saved == values | {"income_growth": "0.000", "spending_growth": "0.000"}
    assert ana.put(ASSUMPTIONS, json=DEFAULTS).status_code == 204
    cleared = ana.get("/api/what-if").json()["assumptions"]
    assert (cleared["balance"], cleared["income"], cleared["savings_rate"]) == (None, None, "0.000")


@pytest.mark.parametrize(
    "change",
    [
        {"income": "-1"},
        {"balance": "10000000"},
        {"savings_rate": "101"},
        {"savings_rate": None},
        {"income_growth": "51"},
        {"spending_growth": "NaN"},
        {"other": "0.001"},
        {"user_id": str(uuid.uuid4())},
    ],
)
def test_rejects_assumptions_that_make_no_sense(ana, change):
    assert ana.put(ASSUMPTIONS, json=DEFAULTS | change).status_code == 422


def test_what_ifs_change_no_other_table(ana, connect_bank):
    connect_bank(ana)
    ana.put("/api/budgets/TRAVEL", json={"limit": "100"})
    ana.post("/api/goals", json={"name": "Trip", "target": "1000", "saved": "10"})
    own = {"scenarios", "plan_assumptions"}

    def everything() -> dict:
        with system_session() as db:
            return {
                name: sorted(db.scalars(text(f'SELECT t::text FROM "{name}" t')))
                for name in Base.metadata.tables
                if name not in own
            }

    before = everything()
    assert before["transactions"] and before["goals"] and before["budgets"]
    scenario = add(ana, LOAN, INCOME, MONEY)
    ana.put(ASSUMPTIONS, json=DEFAULTS | {"balance": "1"})
    ana.put(f"{PATH}/{scenario['id']}", json={"name": "Other", "changes": [MONEY]})
    ana.get("/api/what-if")
    ana.delete(f"{PATH}/{scenario['id']}")
    assert everything() == before


def test_users_cannot_reach_each_others_scenarios(ana, signed_up):
    bo = signed_up("bo@example.com")
    scenario = add(bo)
    bo.put(ASSUMPTIONS, json=DEFAULTS | {"income": "5.00"})
    path = f"{PATH}/{scenario['id']}"
    assert ana.put(path, json={"name": "Mine", "changes": [MONEY]}).status_code == 404
    assert ana.delete(path).status_code == 404
    assert ana.get("/api/what-if").json() == {"scenarios": [], "assumptions": DEFAULTS}
    ana.put(ASSUMPTIONS, json=DEFAULTS)
    assert scenarios(bo) == [scenario]
    assert bo.get("/api/what-if").json()["assumptions"]["income"] == "5.00"


def test_database_hides_and_protects_other_users_plans(ana, signed_up):
    bo = signed_up("bo@example.com")
    add(bo)
    bo.put(ASSUMPTIONS, json=DEFAULTS)
    ana_id, bo_id = user_id("ana@example.com"), user_id("bo@example.com")
    planted = {
        Scenario: Scenario(user_id=bo_id, name="Planted", changes=[]),
        PlanAssumptions: PlanAssumptions(
            user_id=bo_id, savings_rate=0, income_growth=0, spending_growth=0
        ),
    }
    for model, row in planted.items():
        with user_session(ana_id) as db:
            assert db.scalar(select(func.count()).select_from(model)) == 0
        with pytest.raises(DBAPIError, match="row-level security"), user_session(ana_id) as db:
            db.add(row)


def test_what_ifs_need_a_login(ana):
    ana.cookies.clear()
    body = {"name": "Plan", "changes": [LOAN]}
    assert ana.get("/api/what-if").status_code == 401
    assert ana.put(ASSUMPTIONS, json=DEFAULTS).status_code == 401
    assert ana.post(PATH, json=body).status_code == 401
    assert ana.put(f"{PATH}/{uuid.uuid4()}", json=body).status_code == 401
    assert ana.delete(f"{PATH}/{uuid.uuid4()}").status_code == 401
