"""Transfers and duplicates: what still needs an answer from the user, and their answers."""

import datetime as dt
import uuid
from decimal import Decimal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.categories import UNCATEGORIZED
from app.db import user_session
from app.matching import (
    drop_other_suggestions,
    find_same_accounts,
    find_unpaired,
    load,
    lock,
    rematch,
)
from app.models import Account, Match, Transaction
from app.routes.auth import CurrentUser

router = APIRouter(prefix="/api/matches", tags=["matches"])


class SideOut(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    account_name: str
    date: dt.date
    name: str
    amount: Decimal
    currency: str | None


class MatchOut(BaseModel):
    id: uuid.UUID
    # transfer or duplicate
    kind: str
    # For a transfer, where the money left and where it arrived. For a duplicate, the line that
    # wouldn't count and the one that would.
    first: SideOut
    second: SideOut


class UnpairedOut(BaseModel):
    """Money in that names another of the user's accounts, but has no other side there."""

    account_name: str
    other_name: str
    merchant: str
    currency: str | None
    total: Decimal
    first_date: dt.date
    last_date: dt.date
    ids: list[uuid.UUID]


class SameAccountOut(BaseModel):
    """Two accounts with mostly the same transactions, so everything in them counts twice."""

    first_name: str
    second_name: str


class ToCheckOut(BaseModel):
    matches: list[MatchOut]
    unpaired: list[UnpairedOut]
    same_accounts: list[SameAccountOut]


class AnswerIn(BaseModel):
    # Whether the two lines are one movement of money.
    same: bool


class UnpairedIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=5000)
    transfer: bool


@router.get("")
def to_check(user: CurrentUser) -> ToCheckOut:
    """Everything that could still change the totals, newest first."""
    with user_session(user.id) as db:
        matches = db.scalars(select(Match).where(Match.user_id == user.id)).all()
        items, places = load(db, user.id)
        names = dict(
            db.execute(select(Account.id, Account.name).where(Account.user_id == user.id)).all()
        )
    paired = {
        side
        for match in matches
        if match.status != "rejected"
        for side in (match.first_id, match.second_id)
    }
    by_id = {item.id: item for item in items}
    # A bank can call an account a loan later on. Its matches go away at the next sync.
    open_ = [
        match
        for match in matches
        if match.status == "unsure" and {match.first_id, match.second_id} <= by_id.keys()
    ]

    def side(item_id: uuid.UUID) -> SideOut:
        item = by_id[item_id]
        return SideOut(
            id=item.id,
            account_id=item.account_id,
            account_name=names[item.account_id],
            date=item.date,
            name=item.merchant,
            amount=item.amount,
            currency=item.currency,
        )

    return ToCheckOut(
        matches=sorted(
            (
                MatchOut(
                    id=match.id,
                    kind=match.kind,
                    first=side(match.first_id),
                    second=side(match.second_id),
                )
                for match in open_
            ),
            key=lambda match: (match.first.date, match.id),
            reverse=True,
        ),
        unpaired=[
            UnpairedOut(
                account_name=names[group.account_id],
                other_name=names[group.other_id],
                merchant=group.merchant,
                currency=group.items[0].currency,
                total=-sum(item.amount for item in group.items),
                first_date=min(item.date for item in group.items),
                last_date=max(item.date for item in group.items),
                ids=[item.id for item in group.items],
            )
            for group in find_unpaired(items, places, paired)
        ],
        same_accounts=[
            SameAccountOut(first_name=names[first], second_name=names[second])
            for first, second in find_same_accounts(items, places)
        ],
    )


@router.put("/unpaired", status_code=204)
def answer_unpaired(body: UnpairedIn, user: CurrentUser) -> None:
    """Kept as the user's own category, so it can be changed like any other."""
    with user_session(user.id) as db:
        lock(db, user.id)
        db.execute(
            update(Transaction)
            .where(
                Transaction.user_id == user.id,
                Transaction.id.in_(body.ids),
                Transaction.amount < 0,
                Transaction.own_category.is_(None),
                func.coalesce(Transaction.category, UNCATEGORIZED).in_([UNCATEGORIZED, "OTHER"]),
            )
            .values(own_category="TRANSFER" if body.transfer else "INCOME")
        )
        rematch(db, user.id)


@router.put("/{match_id}", status_code=204)
def answer(match_id: uuid.UUID, body: AnswerIn, user: CurrentUser) -> None:
    """Confirm a pair, or keep its two lines apart. Either can be changed later."""
    with user_session(user.id) as db:
        lock(db, user.id)
        match = _find(db, user.id, match_id)
        if body.same and _taken(db, user.id, match):
            raise HTTPException(
                409, "One of these is already matched with another transaction. Undo that first."
            )
        match.status = "confirmed" if body.same else "rejected"
        db.flush()
        if body.same:
            drop_other_suggestions(db, user.id, match)
        # Either side may belong with something else now.
        rematch(db, user.id)


def _taken(db: Session, user_id: uuid.UUID, match: Match) -> bool:
    sides = [match.first_id, match.second_id]
    others = select(Match.id).where(
        Match.user_id == user_id,
        Match.id != match.id,
        Match.status == "confirmed",
        or_(Match.first_id.in_(sides), Match.second_id.in_(sides)),
    )
    return db.scalar(others.limit(1)) is not None


def _find(db: Session, user_id: uuid.UUID, match_id: uuid.UUID) -> Match:
    match = db.scalar(select(Match).where(Match.id == match_id, Match.user_id == user_id))
    if match is None:
        raise HTTPException(404, "That match has changed since. Reload the page.")
    return match
