"""Saved what-if scenarios.

These are only ideas, kept in their own tables. Nothing here writes to accounts, transactions,
budgets or goals. The website works out the results, in loan.ts and whatif.ts, so that they
follow every key press.
"""

import datetime as dt
import uuid
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, PlainSerializer
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db import user_session
from app.fields import ShortName
from app.models import PlanAssumptions, Scenario
from app.routes.auth import CurrentUser

router = APIRouter(prefix="/api/what-if", tags=["what-if"])

MOST_SCENARIOS = 30
MOST_CHANGES = 20

# Written out in full, because "1E+3" is a valid way to send 1000.
Number = Annotated[Decimal, PlainSerializer(lambda value: f"{value:f}", return_type=str)]
Money = Annotated[Number, Field(ge=0, max_digits=9, decimal_places=2)]
AnyMoney = Annotated[Number, Field(max_digits=9, decimal_places=2)]
Rate = Annotated[Number, Field(ge=0, le=100, decimal_places=3)]
Growth = Annotated[Number, Field(ge=-50, le=50, decimal_places=3)]
Day = Annotated[dt.date, Field(ge=dt.date(2000, 1, 1), le=dt.date(2199, 12, 31))]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Common(Strict):
    name: ShortName
    start: Day


class LoanChange(Common):
    """The website works out the number that is left empty."""

    kind: Literal["loan"]
    price: Money | None
    down: Money | None
    apr: Rate | None
    months: Annotated[int, Field(ge=1, le=480)] | None
    payment: Money | None
    # What owning it costs in a month, on top of the loan.
    running: Money


class IncomeChange(Common):
    kind: Literal["income"]
    before: Money
    after: Money


class MoneyChange(Common):
    kind: Literal["money"]
    direction: Literal["in", "out"]
    amount: Money
    repeat: Literal["once", "month", "year"]
    end: Day | None


Change = Annotated[LoanChange | IncomeChange | MoneyChange, Field(discriminator="kind")]


class ScenarioIn(Strict):
    name: ShortName
    changes: list[Change] = Field(min_length=1, max_length=MOST_CHANGES)


class ScenarioOut(BaseModel):
    id: uuid.UUID
    name: str
    changes: list[Change]


class Assumptions(Strict):
    model_config = ConfigDict(from_attributes=True)

    # Null follows the bank data.
    balance: AnyMoney | None = None
    income: Money | None = None
    spending: Money | None = None
    other: AnyMoney | None = None
    # Yearly, in percent.
    savings_rate: Rate = Decimal(0)
    income_growth: Growth = Decimal(0)
    spending_growth: Growth = Decimal(0)


class WhatIfOut(BaseModel):
    # Oldest first.
    scenarios: list[ScenarioOut]
    assumptions: Assumptions


def _out(scenario: Scenario) -> ScenarioOut:
    return ScenarioOut(id=scenario.id, name=scenario.name, changes=scenario.changes)


def _saved_changes(body: ScenarioIn) -> list[dict]:
    return [change.model_dump(mode="json") for change in body.changes]


@router.get("")
def what_if(user: CurrentUser) -> WhatIfOut:
    with user_session(user.id) as db:
        scenarios = db.scalars(
            select(Scenario)
            .where(Scenario.user_id == user.id)
            .order_by(Scenario.created_at, Scenario.id)
        ).all()
        assumptions = db.scalar(select(PlanAssumptions).where(PlanAssumptions.user_id == user.id))
    return WhatIfOut(
        scenarios=[_out(scenario) for scenario in scenarios],
        assumptions=Assumptions.model_validate(assumptions) if assumptions else Assumptions(),
    )


@router.put("/assumptions", status_code=204)
def set_assumptions(body: Assumptions, user: CurrentUser) -> None:
    values = body.model_dump()
    row = insert(PlanAssumptions).values(user_id=user.id, **values)
    with user_session(user.id) as db:
        db.execute(row.on_conflict_do_update(index_elements=[PlanAssumptions.user_id], set_=values))


@router.post("/scenarios", status_code=201)
def add_scenario(body: ScenarioIn, user: CurrentUser) -> ScenarioOut:
    with user_session(user.id) as db:
        count = db.scalar(
            select(func.count()).select_from(Scenario).where(Scenario.user_id == user.id)
        )
        if count >= MOST_SCENARIOS:
            raise HTTPException(
                409, f"You can have {MOST_SCENARIOS} scenarios. Delete one to add another."
            )
        scenario = Scenario(
            id=uuid.uuid4(), user_id=user.id, name=body.name, changes=_saved_changes(body)
        )
        db.add(scenario)
    return _out(scenario)


@router.put("/scenarios/{scenario_id}")
def change_scenario(scenario_id: uuid.UUID, body: ScenarioIn, user: CurrentUser) -> ScenarioOut:
    with user_session(user.id) as db:
        scenario = _find(db, user.id, scenario_id)
        scenario.name = body.name
        scenario.changes = _saved_changes(body)
    return _out(scenario)


@router.delete("/scenarios/{scenario_id}", status_code=204)
def delete_scenario(scenario_id: uuid.UUID, user: CurrentUser) -> None:
    with user_session(user.id) as db:
        db.delete(_find(db, user.id, scenario_id))


def _find(db: Session, user_id: uuid.UUID, scenario_id: uuid.UUID) -> Scenario:
    scenario = db.scalar(
        select(Scenario).where(Scenario.id == scenario_id, Scenario.user_id == user_id)
    )
    if scenario is None:
        raise HTTPException(404, "That scenario no longer exists. Reload the page.")
    return scenario
