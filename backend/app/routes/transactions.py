import datetime as dt
import uuid
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import or_, select, tuple_

from app.db import user_session
from app.models import Account, Transaction
from app.routes.auth import CurrentUser

router = APIRouter(prefix="/api/transactions", tags=["transactions"])


class TransactionOut(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    account_name: str
    date: dt.date
    name: str
    # Positive is money out, negative is money in.
    amount: Decimal
    currency: str | None
    category: str | None
    pending: bool


class PageOut(BaseModel):
    transactions: list[TransactionOut]
    # Pass both back to get the next page. Null on the last page.
    next_date: dt.date | None
    next_id: uuid.UUID | None


@router.get("")
def list_transactions(
    user: CurrentUser,
    account_id: uuid.UUID | None = None,
    search: Annotated[str, Query(max_length=100)] = "",
    before_date: dt.date | None = None,
    before_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> PageOut:
    """Newest first. Pages continue from the last row seen instead of using an offset, so
    transactions that sync in between requests can't shift or repeat rows."""
    query = (
        select(Transaction, Account.name)
        .join(Account, Account.id == Transaction.account_id)
        .where(Transaction.user_id == user.id)
        .order_by(Transaction.date.desc(), Transaction.id.desc())
        .limit(limit + 1)
    )
    if account_id:
        query = query.where(Transaction.account_id == account_id)
    if search.strip():
        term = search.strip()
        query = query.where(
            or_(
                Transaction.name.icontains(term, autoescape=True),
                Transaction.merchant_name.icontains(term, autoescape=True),
            )
        )
    if before_date and before_id:
        query = query.where(tuple_(Transaction.date, Transaction.id) < (before_date, before_id))

    with user_session(user.id) as db:
        rows = db.execute(query).all()
    page = rows[:limit]
    last = page[-1][0] if len(rows) > limit else None
    return PageOut(
        transactions=[
            TransactionOut(
                id=item.id,
                account_id=item.account_id,
                account_name=account_name,
                date=item.date,
                name=item.merchant_name or item.name,
                amount=item.amount,
                currency=item.currency,
                category=item.category,
                pending=item.pending,
            )
            for item, account_name in page
        ],
        next_date=last.date if last else None,
        next_id=last.id if last else None,
    )
