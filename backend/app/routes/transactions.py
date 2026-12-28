import csv
import datetime as dt
import io
import uuid
from collections.abc import Iterator
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import Select, delete, func, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.categories import OWN_CATEGORIES, category_name, kind, matched
from app.db import user_session
from app.fields import PlainText
from app.matching import lock, rematch
from app.models import Account, CategoryRule, Match, Transaction
from app.routes.auth import CurrentUser
from app.scope import Scope

router = APIRouter(prefix="/api/transactions", tags=["transactions"])


class MatchedOut(BaseModel):
    """The transaction in another account that this one belongs with."""

    id: uuid.UUID
    # transfer or duplicate
    kind: str
    # sure, unsure, confirmed or rejected. Only sure and confirmed change what counts.
    status: str
    account_name: str
    name: str
    date: dt.date
    # True for the line of a duplicate that is the one that counts.
    this_counts: bool


class TransactionOut(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    account_name: str
    date: dt.date
    name: str
    # Positive is money out, negative is money in.
    amount: Decimal
    currency: str | None
    # The user's own category if they picked one, and the bank's otherwise.
    category: str | None
    bank_category: str | None
    pending: bool
    # income, spending or not_counted, exactly as the reports count it.
    kind: str
    # What the bank or file calls it, when that says more than the name.
    description: str | None
    paid_from: str | None
    match: MatchedOut | None


class SumOut(BaseModel):
    currency: str | None
    count: int
    money_in: Decimal
    money_out: Decimal


class PageOut(BaseModel):
    transactions: list[TransactionOut]
    # Everything that fits the filters, on all pages together. Only on the first page.
    sums: list[SumOut]
    # Pass both back to get the next page. Null on the last page.
    next_date: dt.date | None
    next_id: uuid.UUID | None


class CategoriesOut(BaseModel):
    categories: list[str]


class CategoryIn(BaseModel):
    # Null goes back to the bank's category.
    category: str | None
    # Also change this merchant's other transactions, and the ones still to come.
    whole_merchant: bool = False


class ChangedOut(BaseModel):
    changed: int


class Filters:
    """What the list and the download can both be narrowed to."""

    def __init__(
        self,
        scope: Scope,
        search: Annotated[PlainText, Query(max_length=100)] = "",
        category: Annotated[PlainText | None, Query(max_length=60)] = None,
        first_date: dt.date | None = None,
        last_date: dt.date | None = None,
        kind: Literal["income", "spending", "not_counted"] | None = None,
    ) -> None:
        self.scope = scope
        self.kind = kind
        self.search = search.strip()
        self.category = category
        self.first_date = first_date
        self.last_date = last_date

    def apply(self, query: Select, user_id: uuid.UUID) -> Select:
        query = query.where(Transaction.user_id == user_id)
        if not self.scope.everything:
            query = query.where(Transaction.account_id.in_(self.scope.accounts(user_id)))
        if self.kind:
            query = query.where(kind() == self.kind)
        if self.search:
            query = query.where(
                or_(
                    Transaction.name.icontains(self.search, autoescape=True),
                    Transaction.merchant_name.icontains(self.search, autoescape=True),
                )
            )
        if self.category:
            # The same rows that the dashboard adds up for this category.
            query = query.where(category_name() == self.category, kind() == "spending")
        if self.first_date:
            query = query.where(Transaction.date >= self.first_date)
        if self.last_date:
            query = query.where(Transaction.date <= self.last_date)
        return query


SUMS = (
    select(
        Transaction.currency,
        func.count().label("count"),
        func.coalesce(-func.sum(Transaction.amount).filter(Transaction.amount < 0), 0).label(
            "money_in"
        ),
        func.coalesce(func.sum(Transaction.amount).filter(Transaction.amount > 0), 0).label(
            "money_out"
        ),
    )
    .group_by(Transaction.currency)
    .order_by(func.count().desc(), Transaction.currency)
)


def _matches(db: Session, user_id: uuid.UUID, ids: list[uuid.UUID]) -> dict[uuid.UUID, MatchedOut]:
    found = {}
    for this, other in ((Match.first_id, Match.second_id), (Match.second_id, Match.first_id)):
        rows = db.execute(
            select(Match, this, Transaction, Account.name)
            .join(Transaction, Transaction.id == other)
            .join(Account, Account.id == Transaction.account_id)
            .where(Match.user_id == user_id, this.in_(ids))
        )
        for match, item_id, item, account_name in rows:
            # A pair that was kept apart matters less than one that is still open or settled.
            if item_id in found and match.status == "rejected":
                continue
            found[item_id] = MatchedOut(
                id=match.id,
                kind=match.kind,
                status=match.status,
                account_name=account_name,
                name=item.merchant_name or item.name,
                date=item.date,
                this_counts=match.kind == "duplicate" and item_id == match.second_id,
            )
    return found


@router.get("")
def list_transactions(
    user: CurrentUser,
    filters: Annotated[Filters, Depends()],
    before_date: dt.date | None = None,
    before_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> PageOut:
    """Newest first. Pages continue from the last row seen instead of using an offset, so
    transactions that sync in between requests can't shift or repeat rows."""
    query = (
        select(Transaction, Account.name, kind())
        .join(Account, Account.id == Transaction.account_id)
        .order_by(Transaction.date.desc(), Transaction.id.desc())
        .limit(limit + 1)
    )
    query = filters.apply(query, user.id)
    if before_date and before_id:
        query = query.where(tuple_(Transaction.date, Transaction.id) < (before_date, before_id))

    with user_session(user.id) as db:
        rows = db.execute(query).all()
        page = rows[:limit]
        matches = _matches(db, user.id, [item.id for item, *_ in page])
        sums = [] if before_date else db.execute(filters.apply(SUMS, user.id)).all()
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
                category=item.own_category or item.category,
                bank_category=item.category,
                pending=item.pending,
                kind=counted_as,
                description=item.name if item.name != item.merchant_name else None,
                paid_from=item.paid_from,
                match=matches.get(item.id),
            )
            for item, account_name, counted_as in page
        ],
        sums=[SumOut.model_validate(row, from_attributes=True) for row in sums],
        next_date=last.date if last else None,
        next_id=last.id if last else None,
    )


@router.get("/categories")
def list_categories(user: CurrentUser) -> CategoriesOut:
    """Every category a transaction can be moved to."""
    return CategoriesOut(categories=OWN_CATEGORIES)


def _safe_cell(text: str) -> str:
    """Spreadsheets run text that starts like a formula, and a merchant picks its own name."""
    return f"'{text}" if text.startswith(("=", "+", "-", "@", "\t", "\r")) else text


@router.get("/export")
def export(user: CurrentUser, filters: Annotated[Filters, Depends()]) -> StreamingResponse:
    """The same transactions as the list, all of them, as a CSV file."""
    query = filters.apply(
        select(Transaction, Account.name, Account.purpose, kind())
        .join(Account, Account.id == Transaction.account_id)
        .order_by(Transaction.date.desc(), Transaction.id.desc()),
        user.id,
    )

    def lines() -> Iterator[str]:
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        # Money in is positive here, which is what people expect in a spreadsheet.
        writer.writerow(
            [
                "Date",
                "Name",
                "Amount",
                "Currency",
                "Category",
                "Account",
                "Pending",
                "Purpose",
                "Counted as",
            ]
        )
        with user_session(user.id) as db:
            rows = db.execute(query.execution_options(yield_per=500))
            for item, account_name, purpose, counted_as in rows:
                writer.writerow(
                    [
                        item.date.isoformat(),
                        _safe_cell(item.merchant_name or item.name),
                        -item.amount,
                        item.currency or "",
                        item.own_category or item.category or "",
                        _safe_cell(account_name),
                        "yes" if item.pending else "no",
                        purpose,
                        counted_as.replace("_", " "),
                    ]
                )
                yield buffer.getvalue()
                buffer.seek(0)
                buffer.truncate()
        yield buffer.getvalue()

    return StreamingResponse(
        lines(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="clearworth-transactions.csv"'},
    )


@router.put("/{transaction_id}/category")
def set_category(transaction_id: uuid.UUID, body: CategoryIn, user: CurrentUser) -> ChangedOut:
    if body.category is not None and body.category not in OWN_CATEGORIES:
        raise HTTPException(422, "Pick a category from the list.")
    with user_session(user.id) as db:
        lock(db, user.id)
        item = db.scalar(
            select(Transaction).where(
                Transaction.id == transaction_id, Transaction.user_id == user.id
            )
        )
        if item is None:
            raise HTTPException(404, "Transaction not found.")
        # Its match decides that it doesn't count, so a category would look saved and do nothing.
        if body.category is not None and db.scalar(
            select(Transaction.id).where(Transaction.id == item.id, Transaction.id.in_(matched()))
        ):
            raise HTTPException(
                409,
                "This is matched with a transaction in another account. Say that they aren't the "
                "same first, and then pick a category.",
            )
        if not body.whole_merchant:
            item.own_category = body.category
            db.flush()
            rematch(db, user.id)
            return ChangedOut(changed=1)

        merchant = item.merchant_name or item.name
        old_rule = db.scalar(
            select(CategoryRule.category).where(
                CategoryRule.user_id == user.id, CategoryRule.merchant == merchant
            )
        )
        if body.category is None:
            db.execute(
                delete(CategoryRule).where(
                    CategoryRule.user_id == user.id, CategoryRule.merchant == merchant
                )
            )
        else:
            rule = insert(CategoryRule).values(
                user_id=user.id, merchant=merchant, category=body.category
            )
            db.execute(
                rule.on_conflict_do_update(
                    index_elements=[CategoryRule.user_id, CategoryRule.merchant],
                    set_={"category": rule.excluded.category},
                )
            )
        result = db.execute(
            update(Transaction)
            .where(
                Transaction.user_id == user.id,
                func.coalesce(Transaction.merchant_name, Transaction.name) == merchant,
                # A fix that differs from the old rule was made on its own, and stays.
                or_(
                    Transaction.id == item.id,
                    Transaction.own_category.is_(None),
                    Transaction.own_category == old_rule,
                ),
            )
            .values(own_category=body.category)
        )
        # Calling something a transfer can be what a match was waiting for.
        rematch(db, user.id)
        return ChangedOut(changed=result.rowcount)
