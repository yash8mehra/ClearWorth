from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from app.categories import SPENDING_CATEGORIES
from app.db import user_session
from app.models import Budget
from app.routes.auth import CurrentUser

router = APIRouter(prefix="/api/budgets", tags=["budgets"])


class BudgetOut(BaseModel):
    category: str
    limit: Decimal


class BudgetsOut(BaseModel):
    budgets: list[BudgetOut]
    # Every category that can have a budget.
    categories: list[str]


class BudgetIn(BaseModel):
    limit: Decimal = Field(gt=0, max_digits=9, decimal_places=2)


def _spending_category(category: str) -> str:
    if category not in SPENDING_CATEGORIES:
        raise HTTPException(404, "That category can't have a budget.")
    return category


Category = Annotated[str, Depends(_spending_category)]


@router.get("")
def list_budgets(user: CurrentUser) -> BudgetsOut:
    with user_session(user.id) as db:
        budgets = db.scalars(
            select(Budget).where(Budget.user_id == user.id).order_by(Budget.category)
        ).all()
    return BudgetsOut(
        budgets=[BudgetOut(category=b.category, limit=b.monthly_limit) for b in budgets],
        categories=SPENDING_CATEGORIES,
    )


@router.put("/{category}", status_code=204)
def set_budget(category: Category, body: BudgetIn, user: CurrentUser) -> None:
    """Add a budget or change its limit."""
    row = insert(Budget).values(user_id=user.id, category=category, monthly_limit=body.limit)
    with user_session(user.id) as db:
        db.execute(
            row.on_conflict_do_update(
                index_elements=[Budget.user_id, Budget.category],
                set_={"monthly_limit": row.excluded.monthly_limit},
            )
        )


@router.delete("/{category}", status_code=204)
def remove_budget(category: Category, user: CurrentUser) -> None:
    with user_session(user.id) as db:
        db.execute(delete(Budget).where(Budget.user_id == user.id, Budget.category == category))
