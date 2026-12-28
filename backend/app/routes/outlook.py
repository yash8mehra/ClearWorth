"""The balance on every past day, and what the next weeks and months are likely to bring."""

import datetime as dt
import uuid
from collections import Counter, defaultdict
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from decimal import Decimal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.balances import AccountHistory, daily_balances, is_plausible
from app.categories import COUNTED_ACCOUNTS, category_name, kind, paid_elsewhere
from app.db import user_session
from app.forecast import (
    MONTHS_NEEDED,
    Balance,
    Flow,
    PastPrediction,
    Spending,
    full_months,
)
from app.models import Account, BankConnection, Budget, Match, Transaction
from app.recurring import Charge, find_paydays, find_recurring, upcoming
from app.routes.auth import CurrentUser
from app.routes.reports import ZERO, Today, main_currency
from app.scope import Scope, ScopeQuery
from app.tips import find_tips

router = APIRouter(prefix="/api/reports", tags=["reports"])

HISTORY_DAYS = 731
UPCOMING_DAYS = 30
# A payment can take this long to show up on the card.
CARD_PAYMENT_DAYS = 5


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PointOut(Out):
    date: dt.date
    # Money in bank accounts, and money owed on credit cards.
    cash: Decimal
    owed: Decimal
    income: Decimal
    spending: Decimal


class LeftOutOut(Out):
    account_id: uuid.UUID
    name: str
    mask: str | None
    balance: Decimal | None
    # type: not a bank account or card. unknown: nobody said what is in it. currency: in another
    # currency. history: its transactions don't add up to its balance.
    reason: str


class BalancesOut(Out):
    currency: str | None
    # Oldest first, one for each day.
    points: list[PointOut]
    left_out: list[LeftOutOut]
    # The bank or account whose shorter history decides where the graph starts, if there is one.
    starts_with: str | None


class RangeOut(Out):
    amount: Decimal
    low: Decimal
    high: Decimal


class MonthPredictionOut(Out):
    month: dt.date
    range: RangeOut
    bills: Decimal
    # How many past predictions the range comes from.
    tested: int


class PastPredictionOut(Out):
    month: dt.date
    predicted: Decimal
    actual: Decimal


class BalancePredictionOut(Out):
    date: dt.date
    range: RangeOut


class ForecastOut(Out):
    currency: str | None
    # How many full months there are, and how many a prediction needs.
    full_months: int
    months_needed: int
    history_start: dt.date | None
    # The bank or account whose history is the shortest, when there are several.
    starts_with: str | None
    # These are empty until there is enough history.
    # Spent this month until now, and what it is likely to reach.
    spent_so_far: Decimal | None
    month_end: RangeOut | None
    past_month_ends: list[PastPredictionOut]
    months: list[MonthPredictionOut]
    past_months: list[PastPredictionOut]
    balance: list[BalancePredictionOut]
    balance_typical_error: Decimal | None


class BillDueOut(Out):
    date: dt.date
    name: str
    category: str
    amount: Decimal
    varies: bool
    # Also when a payment app takes it from there. False for bills on a credit card, which leave
    # checking later as part of its payment.
    from_checking: bool


class PaydayOut(Out):
    date: dt.date
    name: str
    amount: Decimal


class CardPaymentOut(Out):
    date: dt.date
    # The card, and what is owed on it now. The bank doesn't say how much will be paid.
    name: str
    amount: Decimal


class UpcomingOut(Out):
    currency: str | None
    days: int
    bills: list[BillDueOut]
    payday: PaydayOut | None
    # Money in checking accounts now, and what is left of it once the bills and card
    # payments that come out of it before payday are paid. Null without a checking account.
    checking: Decimal | None
    bills_before_payday: Decimal
    # Only cards that are regularly paid from checking, and only payments before payday.
    card_payments: list[CardPaymentOut]
    owed_on_cards: Decimal
    left_until_payday: Decimal | None


class TipOut(Out):
    kind: str
    category: str
    name: str | None
    date: dt.date | None
    amount: Decimal
    compared_with: Decimal
    difference: Decimal
    based_on: int


class TipsOut(Out):
    currency: str | None
    tips: list[TipOut]


@dataclass(frozen=True)
class Row:
    id: uuid.UUID
    account_id: uuid.UUID
    date: dt.date
    name: str
    amount: Decimal
    category: str
    kind: str
    pending: bool
    # A card or another bank paid for it, so this account's balance never moved.
    paid_elsewhere: bool


@dataclass(frozen=True)
class History:
    currency: str | None
    accounts: list[Account]
    # In the main currency only.
    rows: list[Row]
    # The first day that every bank and every added account covers.
    start: dt.date | None
    starts_with: str | None


def _load(db: Session, user_id: uuid.UUID, today: dt.date, scope: ScopeQuery) -> History:
    accounts = db.scalars(
        select(Account)
        .where(Account.user_id == user_id, Account.id.in_(scope.accounts(user_id)))
        .order_by(Account.name, Account.id)
    ).all()
    banks = dict(
        db.execute(
            select(BankConnection.id, BankConnection.institution_name).where(
                BankConnection.user_id == user_id
            )
        ).all()
    )
    found = db.execute(
        select(
            Transaction.id,
            Transaction.account_id,
            Transaction.date,
            func.coalesce(Transaction.merchant_name, Transaction.name).label("name"),
            Transaction.amount,
            category_name().label("category"),
            kind().label("kind"),
            Transaction.pending,
            paid_elsewhere().label("paid_elsewhere"),
            Transaction.currency,
        )
        .where(
            Transaction.user_id == user_id,
            Transaction.account_id.in_(scope.accounts(user_id)),
            Transaction.date >= today - dt.timedelta(days=HISTORY_DAYS),
        )
        .order_by(Transaction.date)
    ).all()
    currency = main_currency(Counter(row.currency for row in found))
    rows = [Row(*row[:-1]) for row in found if row.currency == currency]

    # An added account has a history of its own. A bank gives all of its accounts at once.
    bank_of = {account.id: account.connection_id or account.id for account in accounts}
    banks |= {account.id: account.name for account in accounts if not account.connection_id}
    first: dict[uuid.UUID, dt.date] = {}
    for row in rows:
        first.setdefault(bank_of[row.account_id], row.date)
    latest = max(first, key=lambda bank: first[bank], default=None)
    return History(
        currency=currency,
        accounts=list(accounts),
        rows=rows,
        start=min(first[latest], today) if latest else None,
        starts_with=banks[latest] if latest and len(set(first.values())) > 1 else None,
    )


def _balances(
    history: History, today: dt.date
) -> tuple[dict[Account, dict[dt.date, Decimal]], dict[Account, str]]:
    """Daily balances for each account that has them, and the reason for each that doesn't."""
    out_by_day: defaultdict[uuid.UUID, defaultdict[dt.date, Decimal]] = defaultdict(
        lambda: defaultdict(Decimal)
    )
    for row in history.rows:
        # Banks leave pending transactions out of the balance.
        if not row.pending and not row.paid_elsewhere:
            out_by_day[row.account_id][row.date] += row.amount

    found, left_out = {}, {}
    for account in history.accounts:
        if account.type not in COUNTED_ACCOUNTS:
            left_out[account] = "type"
        elif account.current_balance is None:
            left_out[account] = "unknown"
        elif account.currency != history.currency or history.start is None:
            left_out[account] = "currency"
        else:
            balances = daily_balances(
                AccountHistory(
                    owed=account.type == "credit",
                    current=account.current_balance,
                    out_by_day=out_by_day[account.id],
                ),
                history.start,
                today,
            )
            if is_plausible(balances):
                found[account] = balances
            else:
                left_out[account] = "history"
    return found, left_out


@router.get("/balances")
def balances(user: CurrentUser, today: Today, scope: Scope) -> BalancesOut:
    with user_session(user.id) as db:
        history = _load(db, user.id, today, scope)
        found, left_out = _balances(history, today)

    income: defaultdict[dt.date, Decimal] = defaultdict(lambda: ZERO)
    spending: defaultdict[dt.date, Decimal] = defaultdict(lambda: ZERO)
    for row in history.rows:
        if row.kind == "income":
            income[row.date] -= row.amount
        elif row.kind == "spending":
            spending[row.date] += row.amount

    points = []
    # Without a balance to show, income and spending still make a graph.
    day = history.start or today + dt.timedelta(days=1)
    while day <= today:
        points.append(
            PointOut(
                date=day,
                cash=sum((d[day] for a, d in found.items() if a.type == "depository"), ZERO),
                owed=sum((d[day] for a, d in found.items() if a.type == "credit"), ZERO),
                income=income[day],
                spending=spending[day],
            )
        )
        day += dt.timedelta(days=1)
    return BalancesOut(
        currency=history.currency,
        points=points,
        left_out=[
            LeftOutOut(
                account_id=account.id,
                name=account.name,
                mask=account.mask,
                balance=account.current_balance,
                reason=reason,
            )
            for account, reason in left_out.items()
        ],
        starts_with=history.starts_with,
    )


def _spending(history: History, today: dt.date) -> Spending | None:
    if history.start is None:
        return None
    charges = [
        Charge(row.date, row.name, row.category, row.amount)
        for row in history.rows
        if row.kind == "spending"
    ]
    return Spending(charges, history.start, today)


def _past(predictions: Sequence[PastPrediction]) -> list[PastPredictionOut]:
    return [PastPredictionOut.model_validate(item) for item in predictions]


@router.get("/forecast")
def forecast(user: CurrentUser, today: Today, scope: Scope) -> ForecastOut:
    with user_session(user.id) as db:
        history = _load(db, user.id, today, scope)
        found, _ = _balances(history, today)
    spending = _spending(history, today)
    count = len(full_months(history.start, today)) if history.start else 0
    ready = spending is not None and count >= MONTHS_NEEDED

    balance = None
    if ready and found:
        ids = {account.id for account in found}
        balance = Balance(
            [
                Flow(row.date, row.name, row.amount, row.kind)
                for row in history.rows
                if row.account_id in ids and not row.pending and not row.paid_elsewhere
            ],
            sum(
                (d[today] if a.type == "depository" else -d[today] for a, d in found.items()), ZERO
            ),
            history.start,
            today,
        )
    return ForecastOut(
        currency=history.currency,
        full_months=count,
        months_needed=MONTHS_NEEDED,
        history_start=history.start,
        starts_with=history.starts_with,
        spent_so_far=spending.so_far() if ready else None,
        month_end=RangeOut.model_validate(spending.month_end()) if ready else None,
        past_month_ends=_past(spending.past_month_ends()) if ready else [],
        months=[MonthPredictionOut.model_validate(m) for m in spending.next_months()]
        if ready
        else [],
        past_months=_past(spending.past_predictions()) if ready else [],
        balance=[BalancePredictionOut.model_validate(day) for day in balance.next_days()]
        if balance
        else [],
        balance_typical_error=balance.typical_error() if balance else None,
    )


def _cards(history: History) -> list[Account]:
    return [
        account
        for account in history.accounts
        if account.type == "credit"
        and account.currency == history.currency
        and account.current_balance is not None
    ]


def _card_payments(
    history: History, checking: Collection[uuid.UUID], today: dt.date, until: dt.date
) -> list[CardPaymentOut]:
    """The next regular payment from checking to each card, as if it paid off what is owed now."""
    posted = [row for row in history.rows if not row.pending]
    sent = [
        row
        for row in posted
        if row.account_id in checking and row.category == "LOAN_PAYMENTS" and row.amount > 0
    ]
    found = []
    for card in _cards(history):
        received = [row for row in posted if row.account_id == card.id and row.amount < 0]
        # The amounts swing too much to look like a bill, so only the dates are compared.
        regular = find_recurring(
            (
                Charge(row.date, card.name, row.category, Decimal(1))
                for row in sent
                if any(
                    other.amount == -row.amount
                    and abs((other.date - row.date).days) <= CARD_PAYMENT_DAYS
                    for other in received
                )
            ),
            today,
        )
        dates = [date for item in regular for date in upcoming(item, today, until)]
        if dates and card.current_balance > 0:
            found.append(
                CardPaymentOut(date=min(dates), name=card.name, amount=card.current_balance)
            )
    return sorted(found, key=lambda item: (item.date, item.name))


def _paid_from_checking(
    db: Session, user_id: uuid.UUID, history: History, checking: Collection[uuid.UUID]
) -> set[uuid.UUID]:
    """Transactions whose money left a checking account, also the ones listed by a payment app
    that took it from there. The bank's own line is then a duplicate or a transfer."""
    rows = {row.id: row for row in history.rows}
    found = {row.id for row in history.rows if row.account_id in checking}
    pairs = db.execute(
        select(Match.kind, Match.first_id, Match.second_id).where(
            Match.user_id == user_id, Match.status.in_(["sure", "confirmed"])
        )
    ).all()
    # What an app took from the bank, as (account, amount) with the days it did.
    taken: defaultdict[tuple, list[dt.date]] = defaultdict(list)
    for pair in pairs:
        if pair.first_id not in found or pair.second_id not in rows:
            continue
        other = rows[pair.second_id]
        if pair.kind == "duplicate":
            found.add(other.id)
        elif other.account_id not in checking:
            taken[other.account_id, -other.amount].append(other.date)
    for row in history.rows:
        days = taken.get((row.account_id, row.amount), [])
        if row.kind == "spending" and any(abs((row.date - day).days) <= 1 for day in days):
            found.add(row.id)
    return found


@router.get("/upcoming")
def upcoming_bills(user: CurrentUser, today: Today, scope: Scope) -> UpcomingOut:
    with user_session(user.id) as db:
        history = _load(db, user.id, today, scope)
        checking = {
            account.id: account.current_balance
            for account in history.accounts
            if account.subtype == "checking"
            and account.currency == history.currency
            and account.current_balance is not None
        }
        paid = _paid_from_checking(db, user.id, history, checking)
    until = today + dt.timedelta(days=UPCOMING_DAYS)
    from_checking = {(row.date, row.name, row.amount) for row in history.rows if row.id in paid}
    spending = _spending(history, today)
    due = sorted(
        (
            BillDueOut(
                date=date,
                name=bill.name,
                category=bill.category,
                amount=bill.amount,
                varies=bill.varies,
                from_checking=(bill.last_date, bill.name, bill.charges[-1].amount) in from_checking,
            )
            for bill in (spending.bills(today) if spending else [])
            for date in upcoming(bill, today, until)
        ),
        key=lambda item: (item.date, item.name),
    )
    pay = find_paydays(
        (
            Charge(row.date, row.name, row.category, -row.amount)
            for row in history.rows
            if row.kind == "income" and row.amount < 0 and row.date <= today
        ),
        today,
    )
    payday = min(
        (
            PaydayOut(date=date, name=item.name, amount=item.amount)
            for item in pay
            for date in upcoming(item, today, until)
        ),
        key=lambda item: (item.date, -item.amount),
        default=None,
    )
    before = sum(
        (
            bill.amount
            for bill in due
            if bill.from_checking and (not payday or bill.date < payday.date)
        ),
        ZERO,
    )
    payments = [
        item
        for item in _card_payments(history, checking, today, until)
        if not payday or item.date < payday.date
    ]
    total = sum(checking.values(), ZERO) if checking else None
    return UpcomingOut(
        currency=history.currency,
        days=UPCOMING_DAYS,
        bills=due,
        payday=payday,
        checking=total,
        bills_before_payday=before,
        card_payments=payments,
        owed_on_cards=sum((max(card.current_balance, ZERO) for card in _cards(history)), ZERO),
        left_until_payday=total - before - sum((item.amount for item in payments), ZERO)
        if total is not None
        else None,
    )


@router.get("/tips")
def tips(user: CurrentUser, today: Today, scope: Scope) -> TipsOut:
    with user_session(user.id) as db:
        history = _load(db, user.id, today, scope)
        budgets = {
            budget.category: budget.monthly_limit
            for budget in db.scalars(select(Budget).where(Budget.user_id == user.id))
        }
        # A budget is for everything someone spends, so a part of it says nothing about it.
        if not scope.everything:
            budgets = {}
    spending = _spending(history, today)
    found = find_tips(spending, budgets) if spending else []
    return TipsOut(currency=history.currency, tips=[TipOut.model_validate(tip) for tip in found])
