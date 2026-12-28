import datetime as dt
import uuid
from collections import Counter
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import AfterValidator, BaseModel, Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import user_session
from app.fields import without_control_characters
from app.goals import ZERO, progress
from app.models import Account, Goal, Transaction
from app.routes.auth import CurrentUser
from app.routes.reports import Today, main_currency

router = APIRouter(prefix="/api/goals", tags=["goals"])

MOST_GOALS = 50
LATEST_DATE = dt.date(2199, 12, 31)
ACCOUNT_TAKEN = "Another goal already follows that account. Pick a different one."


class GoalAccountOut(BaseModel):
    id: uuid.UUID
    name: str
    mask: str | None


class GoalOut(BaseModel):
    id: uuid.UUID
    name: str
    target: Decimal
    saved: Decimal
    left: Decimal
    reached: bool
    monthly_needed: Decimal | None
    currency: str | None
    target_date: dt.date | None
    # The account whose balance is the amount saved. Null when the user keeps it up to date.
    account: GoalAccountOut | None


class AccountChoiceOut(GoalAccountOut):
    subtype: str | None
    balance: Decimal
    currency: str | None
    # The goal that already follows this account.
    goal_id: uuid.UUID | None


class GoalsOut(BaseModel):
    # Goals still to reach come first, and the ones with the nearest date before the others.
    goals: list[GoalOut]
    # Every bank account that a goal can follow.
    accounts: list[AccountChoiceOut]


class GoalIn(BaseModel):
    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=60),
        AfterValidator(without_control_characters),
    ]
    target: Decimal = Field(gt=0, max_digits=9, decimal_places=2)
    # Ignored when an account is followed.
    saved: Decimal = Field(default=ZERO, ge=0, max_digits=9, decimal_places=2)
    account_id: uuid.UUID | None = None
    target_date: dt.date | None = Field(default=None, le=LATEST_DATE)


def _accounts(db: Session, user_id: uuid.UUID) -> dict[uuid.UUID, Account]:
    """Bank accounts with a known balance. What is owed on a card isn't savings."""
    found = db.scalars(
        select(Account)
        .where(
            Account.user_id == user_id,
            Account.type == "depository",
            Account.current_balance.is_not(None),
        )
        .order_by(Account.name, Account.id)
    )
    return {account.id: account for account in found}


def _main_currency(db: Session, user_id: uuid.UUID) -> str | None:
    counts = db.execute(
        select(Transaction.currency, func.count())
        .where(Transaction.user_id == user_id)
        .group_by(Transaction.currency)
    ).all()
    return main_currency(Counter({currency: count for currency, count in counts}))


def _out(
    goal: Goal, accounts: dict[uuid.UUID, Account], currency: str | None, today: dt.date
) -> GoalOut:
    account = accounts.get(goal.account_id) if goal.account_id else None
    saved = account.current_balance if account else goal.saved
    now = progress(goal.target, saved, goal.target_date, today)
    return GoalOut(
        id=goal.id,
        name=goal.name,
        target=goal.target,
        saved=now.saved,
        left=now.left,
        reached=now.reached,
        monthly_needed=now.monthly_needed,
        currency=(account.currency if account else None) or goal.currency or currency,
        target_date=goal.target_date,
        account=GoalAccountOut(id=account.id, name=account.name, mask=account.mask)
        if account
        else None,
    )


@router.get("")
def list_goals(user: CurrentUser, today: Today) -> GoalsOut:
    with user_session(user.id) as db:
        goals = db.scalars(
            select(Goal).where(Goal.user_id == user.id).order_by(Goal.created_at, Goal.id)
        ).all()
        accounts = _accounts(db, user.id)
        currency = _main_currency(db, user.id)
    followed = {goal.account_id: goal.id for goal in goals}
    shown = [_out(goal, accounts, currency, today) for goal in goals]
    return GoalsOut(
        goals=sorted(shown, key=lambda goal: (goal.reached, goal.target_date or dt.date.max)),
        accounts=[
            AccountChoiceOut(
                id=account.id,
                name=account.name,
                mask=account.mask,
                subtype=account.subtype,
                balance=account.current_balance,
                currency=account.currency,
                goal_id=followed.get(account.id),
            )
            for account in accounts.values()
        ],
    )


def _save(db: Session, goal: Goal, body: GoalIn, today: dt.date) -> None:
    # A date that has passed since it was picked doesn't stop the rest from being changed.
    if body.target_date and body.target_date != goal.target_date and body.target_date <= today:
        raise HTTPException(422, "Pick a date after today, or leave it empty.")
    goal.name = body.name
    goal.target = body.target
    goal.target_date = body.target_date
    if body.account_id is None:
        goal.account_id = None
        goal.saved = body.saved
        goal.currency = goal.currency or _main_currency(db, goal.user_id)
        return
    account = _accounts(db, goal.user_id).get(body.account_id)
    if account is None:
        raise HTTPException(422, "Pick an account from the list.")
    goal.account_id = account.id
    goal.saved = max(account.current_balance, ZERO)
    goal.currency = account.currency


@router.post("", status_code=201)
def add_goal(body: GoalIn, user: CurrentUser, today: Today) -> GoalOut:
    try:
        with user_session(user.id) as db:
            count = db.scalar(select(func.count()).select_from(Goal).where(Goal.user_id == user.id))
            if count >= MOST_GOALS:
                raise HTTPException(
                    409, f"You can have {MOST_GOALS} goals. Delete one to add another."
                )
            goal = Goal(id=uuid.uuid4(), user_id=user.id)
            _save(db, goal, body, today)
            db.add(goal)
            db.flush()
            # Read back the amounts the way the database rounds and writes them.
            db.refresh(goal)
            return _out(goal, _accounts(db, user.id), goal.currency, today)
    except IntegrityError:
        raise HTTPException(409, ACCOUNT_TAKEN) from None


@router.put("/{goal_id}")
def change_goal(goal_id: uuid.UUID, body: GoalIn, user: CurrentUser, today: Today) -> GoalOut:
    try:
        with user_session(user.id) as db:
            goal = _find(db, user.id, goal_id)
            _save(db, goal, body, today)
            db.flush()
            # Read back the amounts the way the database rounds and writes them.
            db.refresh(goal)
            return _out(goal, _accounts(db, user.id), goal.currency, today)
    except IntegrityError:
        raise HTTPException(409, ACCOUNT_TAKEN) from None


@router.delete("/{goal_id}", status_code=204)
def delete_goal(goal_id: uuid.UUID, user: CurrentUser) -> None:
    with user_session(user.id) as db:
        db.delete(_find(db, user.id, goal_id))


def _find(db: Session, user_id: uuid.UUID, goal_id: uuid.UUID) -> Goal:
    goal = db.scalar(select(Goal).where(Goal.id == goal_id, Goal.user_id == user_id))
    if goal is None:
        raise HTTPException(404, "That goal no longer exists. Reload the page.")
    return goal
