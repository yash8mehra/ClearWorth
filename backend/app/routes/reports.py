"""Figures for the dashboard, worked out from the saved transactions on every request.

Nothing here is stored, so the totals can't drift away from the transactions.
"""

import datetime as dt
import uuid
from collections import Counter, defaultdict
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select

from app.categories import SAVINGS_ACCOUNTS, category_name, kind
from app.db import user_session
from app.models import Account, Transaction
from app.recurring import Charge, find_recurring
from app.routes.auth import CurrentUser
from app.scope import Scope

router = APIRouter(prefix="/api/reports", tags=["reports"])

MONTHS_SHOWN = 12
RECURRING_HISTORY_DAYS = 400
ZERO = Decimal("0.00")


def server_today() -> dt.date:
    return dt.datetime.now(dt.UTC).date()


def visitor_today(today: dt.date | None = None) -> dt.date:
    """The visitor's own date, which decides what "this month" means. It is never more than
    a day from the server's, so anything further away is ignored."""
    server = server_today()
    return today if today and abs((today - server).days) <= 1 else server


Today = Annotated[dt.date, Depends(visitor_today)]


class CategoryOut(BaseModel):
    category: str
    # Below zero when refunds were larger than purchases.
    amount: Decimal


class AccountMonthOut(BaseModel):
    """One account's part of a month. The parts add up to the month exactly."""

    account_id: uuid.UUID
    income: Decimal
    spending: Decimal
    not_counted_in: Decimal
    not_counted_out: Decimal


class MonthOut(BaseModel):
    # The first day of the month.
    month: dt.date
    income: Decimal
    spending: Decimal
    categories: list[CategoryOut]
    # Transfers, cash withdrawals and card payments, reported so that every dollar is
    # accounted for.
    not_counted_in: Decimal
    not_counted_out: Decimal
    # What went into savings accounts, minus what came out. Null without such an account.
    to_savings: Decimal | None
    # Only accounts with transactions in this month.
    accounts: list[AccountMonthOut]


class SummaryOut(BaseModel):
    currency: str | None
    # Transactions left out because they are in another currency.
    other_currency_count: int
    # The first saved transaction, which can be older than the months shown.
    history_start: dt.date | None
    # Oldest first, with no gaps.
    months: list[MonthOut]


class RecurringItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str
    category: str
    amount: Decimal
    previous_amount: Decimal | None
    varies: bool
    every: str
    last_date: dt.date
    next_date: dt.date
    monthly_cost: Decimal


class RecurringOut(BaseModel):
    currency: str | None
    monthly_total: Decimal
    items: list[RecurringItemOut]


def _month_before(month: dt.date, count: int) -> dt.date:
    years, index = divmod(month.year * 12 + month.month - 1 - count, 12)
    return dt.date(years, index + 1, 1)


def main_currency(counts: Counter[str | None]) -> str | None:
    """Amounts in different currencies can't be added, so reports use the most common one."""
    return max(counts, key=lambda currency: (counts[currency], currency or ""), default=None)


@router.get("/summary")
def summary(user: CurrentUser, today: Today, scope: Scope) -> SummaryOut:
    this_month = today.replace(day=1)
    start = _month_before(this_month, MONTHS_SHOWN - 1)
    # Transactions can be dated a day ahead of the visitor, which could start a new month.
    end = _month_before(this_month, -1)
    savings = select(Account.id).where(
        Account.user_id == user.id,
        Account.type == "depository",
        Account.subtype.in_(SAVINGS_ACCOUNTS),
        Account.id.in_(scope.accounts(user.id)),
    )
    mine = Transaction.user_id == user.id, Transaction.account_id.in_(scope.accounts(user.id))
    # Grouped under these names, so that Postgres sees each expression only once.
    rows_by_kind = (
        select(
            Transaction.account_id,
            Transaction.currency,
            func.date_trunc("month", Transaction.date).label("month"),
            kind().label("kind"),
            category_name().label("category"),
            Transaction.amount,
            Transaction.account_id.in_(savings).label("in_savings"),
        )
        .where(*mine, Transaction.date >= start, Transaction.date < end)
        .subquery()
    )
    columns = rows_by_kind.c
    query = select(
        columns.account_id,
        columns.currency,
        columns.month,
        columns.kind,
        columns.category,
        func.sum(columns.amount).label("total"),
        func.sum(columns.amount).filter(columns.amount < 0).label("money_in"),
        func.sum(columns.amount).filter(columns.in_savings).label("savings_out"),
        func.count().label("count"),
    ).group_by(columns.account_id, columns.currency, columns.month, columns.kind, columns.category)
    with user_session(user.id) as db:
        rows = db.execute(query).all()
        counts: Counter[str | None] = Counter()
        for row in rows:
            counts[row.currency] += row.count
        currency = main_currency(counts)
        history_start = db.scalar(
            select(func.min(Transaction.date)).where(
                *mine,
                Transaction.currency.is_not_distinct_from(currency),
            )
        )
        has_savings = db.scalar(
            select(savings.where(Account.currency.is_not_distinct_from(currency)).exists())
        )

    rows = [row for row in rows if row.currency == currency]
    if not rows:
        return SummaryOut(currency=None, other_currency_count=0, history_start=None, months=[])

    accounts: defaultdict[dt.date, dict[uuid.UUID, AccountMonthOut]] = defaultdict(dict)
    spending: defaultdict[dt.date, defaultdict[str, Decimal]] = defaultdict(
        lambda: defaultdict(lambda: ZERO)
    )
    to_savings: defaultdict[dt.date, Decimal] = defaultdict(lambda: ZERO)
    for row in rows:
        month = row.month.date()
        to_savings[month] -= row.savings_out or ZERO
        part = accounts[month].setdefault(
            row.account_id,
            AccountMonthOut(
                account_id=row.account_id,
                income=ZERO,
                spending=ZERO,
                not_counted_in=ZERO,
                not_counted_out=ZERO,
            ),
        )
        if row.kind == "income":
            part.income -= row.total
        elif row.kind == "spending":
            part.spending += row.total
            spending[month][row.category] += row.total
        else:
            money_in = row.money_in or ZERO
            part.not_counted_in -= money_in
            part.not_counted_out += row.total - money_in

    month = min(row.month.date() for row in rows)
    months = []
    while month <= this_month:
        parts = list(accounts[month].values())
        months.append(
            MonthOut(
                month=month,
                income=sum((part.income for part in parts), ZERO),
                spending=sum((part.spending for part in parts), ZERO),
                categories=[
                    CategoryOut(category=name, amount=amount)
                    for name, amount in sorted(
                        spending[month].items(), key=lambda item: (-item[1], item[0])
                    )
                ],
                not_counted_in=sum((part.not_counted_in for part in parts), ZERO),
                not_counted_out=sum((part.not_counted_out for part in parts), ZERO),
                to_savings=to_savings[month] if has_savings else None,
                accounts=sorted(parts, key=lambda part: part.account_id),
            )
        )
        month = _month_before(month, -1)
    return SummaryOut(
        currency=currency,
        other_currency_count=counts.total() - counts[currency],
        history_start=history_start,
        months=months,
    )


@router.get("/recurring")
def recurring(user: CurrentUser, today: Today, scope: Scope) -> RecurringOut:
    query = select(
        Transaction.date,
        func.coalesce(Transaction.merchant_name, Transaction.name).label("name"),
        category_name().label("category"),
        Transaction.amount,
        Transaction.currency,
    ).where(
        Transaction.user_id == user.id,
        Transaction.account_id.in_(scope.accounts(user.id)),
        Transaction.date >= today - dt.timedelta(days=RECURRING_HISTORY_DAYS),
        Transaction.amount > 0,
        kind() == "spending",
    )
    with user_session(user.id) as db:
        rows = db.execute(query).all()
    currency = main_currency(Counter(row.currency for row in rows))
    items = find_recurring(
        (
            Charge(row.date, row.name, row.category, row.amount)
            for row in rows
            if row.currency == currency
        ),
        today,
    )
    return RecurringOut(
        currency=currency,
        monthly_total=sum((item.monthly_cost for item in items), ZERO),
        items=[RecurringItemOut.model_validate(item) for item in items],
    )
