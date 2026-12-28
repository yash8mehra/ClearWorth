"""Accounts that the user adds and fills from downloaded files, next to the connected banks."""

import datetime as dt
import uuid
from collections import Counter
from collections.abc import Collection, Mapping
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import Row, delete, func, select
from sqlalchemy.orm import Session

from app.db import user_session
from app.fields import ShortName
from app.matching import can_be_same, is_same_account, load, lock, place, rematch, shared_lines
from app.models import Account, Match, Transaction
from app.routes.auth import CurrentUser
from app.routes.connections import keep_goal_balances
from app.routes.reports import Today
from app.security import limit_attempts
from app.statements import Line, Statement, StatementError, read_statement
from app.sync import apply_category_rules, upsert

router = APIRouter(prefix="/api/accounts", tags=["accounts"])

MOST_ACCOUNTS = 50
MOST_TRANSACTIONS = 100_000
IMPORTS_PER_HOUR = 120
# The website's proxy lets a little more through, for what JSON adds.
LONGEST_FILE = 5_000_000

Purpose = Literal["personal", "business"]
Kind = Literal["checking", "savings", "credit card", "wallet"]
Money = Annotated[Decimal, Field(max_digits=11, decimal_places=2)]


class AccountIn(BaseModel):
    name: ShortName
    purpose: Purpose
    # What is in it today, or what is owed on a card. A file can fill this in too.
    balance: Money | None = None


class NewAccountIn(AccountIn):
    institution: ShortName
    kind: Kind


class AddedOut(BaseModel):
    id: uuid.UUID


class ImportIn(BaseModel):
    text: str = Field(max_length=LONGEST_FILE)
    # The bank writes purchases as positive amounts. Null does what the account's last file did.
    flip: bool | None = None
    # For dates that could be read both ways. Null also follows the last file, or guesses.
    day_first: bool | None = None
    # Only say what the file would do.
    preview: bool = False


class LeftOutOut(BaseModel):
    reason: str
    count: int


class ImportOut(BaseModel):
    # The provider whose columns the file has. Null for plain columns.
    institution: str | None
    first_date: dt.date
    last_date: dt.date
    added: int
    # In an earlier file already, so they aren't added again.
    already_here: int
    # How many of those the file corrects, such as a payment that was pending.
    changed: int
    # Saved from an earlier file, and failed or cancelled since.
    removed: int
    # How the file was read. `dates_unclear` is when its dates also fit the other way around.
    flipped: bool
    day_first: bool | None
    dates_unclear: bool
    left_out: list[LeftOutOut]
    # What the added transactions bring in and take out, in the file's main currency.
    currency: str
    money_in: Decimal
    money_out: Decimal
    balance: Decimal | None
    balance_date: dt.date | None
    # Added transactions that turned out to be the other side of one in another account.
    transfers: int
    duplicates: int
    to_check: int
    # Another account that has most of the same transactions.
    same_as: str | None


@router.post("", status_code=201)
def add_account(body: NewAccountIn, user: CurrentUser, today: Today) -> AddedOut:
    account = Account(
        id=uuid.uuid4(),
        user_id=user.id,
        bank_name=body.name,
        institution=body.institution,
        purpose=body.purpose,
        type="credit" if body.kind == "credit card" else "depository",
        subtype=body.kind,
        current_balance=body.balance,
        balance_date=today if body.balance is not None else None,
        balance_includes=today if body.balance is not None else None,
        currency="USD",
    )
    account.provider_account_id = f"own-{account.id}"
    with user_session(user.id) as db:
        lock(db, user.id)
        count = db.scalar(
            select(func.count())
            .select_from(Account)
            .where(Account.user_id == user.id, Account.connection_id.is_(None))
        )
        if count >= MOST_ACCOUNTS:
            raise HTTPException(
                409, f"You can add {MOST_ACCOUNTS} accounts. Remove one to add another."
            )
        db.add(account)
    return AddedOut(id=account.id)


@router.put("/{account_id}", status_code=204)
def change_account(account_id: uuid.UUID, body: AccountIn, user: CurrentUser, today: Today) -> None:
    with user_session(user.id) as db:
        account = _find(db, user.id, account_id)
        account.purpose = body.purpose
        if account.connection_id is not None:
            # Null follows the bank's name, also when the bank changes it.
            account.own_name = None if body.name == account.bank_name else body.name
            return
        account.bank_name = body.name
        if body.balance is None:
            account.current_balance = account.balance_date = account.balance_includes = None
        elif body.balance != account.current_balance:
            account.current_balance = body.balance
            account.balance_date = account.balance_includes = today


@router.delete("/{account_id}", status_code=204)
def remove_account(account_id: uuid.UUID, user: CurrentUser) -> None:
    with user_session(user.id) as db:
        lock(db, user.id)
        account = _find(db, user.id, account_id)
        _only_own(account, "This account comes with its bank. Disconnect the bank to remove it.")
        keep_goal_balances(db, user.id, Account.id == account_id)
        db.delete(account)
        db.flush()
        # A line that was matched with one of these transactions counts by itself again.
        rematch(db, user.id)


@router.post("/{account_id}/import")
def import_file(
    account_id: uuid.UUID, body: ImportIn, user: CurrentUser, today: Today
) -> ImportOut:
    """Add what is new in a file. Sending the same file twice changes nothing."""
    limit_attempts("import", str(user.id), limit=IMPORTS_PER_HOUR, window_seconds=3600)
    with user_session(user.id) as db:
        account = _find(db, user.id, account_id)
        _only_own(account, "This account is filled by its bank, so it doesn't take files.")
    flip = bool(account.files_flipped) if body.flip is None else body.flip
    try:
        statement = read_statement(
            body.text,
            today,
            flip=flip,
            day_first=account.files_day_first if body.day_first is None else body.day_first,
            currency=account.currency or "USD",
        )
    except StatementError as error:
        raise HTTPException(422, str(error)) from None
    flip = flip and statement.institution is None
    with user_session(user.id) as db:
        lock(db, user.id)
        account = _find(db, user.id, account_id)
        if statement.institution and not _same_provider(statement.institution, account):
            raise HTTPException(
                422,
                f"This is a {statement.institution} file, and {account.name} is a "
                f"{account.institution} account. Pick the account it belongs to.",
            )
        # A preview does everything and takes it back, so what it says is what will happen.
        attempt = db.begin_nested()
        result = _save(db, account, statement, flip)
        if statement.institution is None:
            account.files_flipped = flip
        # A guess isn't worth remembering, and a file that doesn't say changes nothing.
        if statement.day_first is not None and (
            not statement.dates_unclear or body.day_first is not None
        ):
            account.files_day_first = statement.day_first
        if body.preview:
            attempt.rollback()
        else:
            attempt.commit()
    return result


def _find(db: Session, user_id: uuid.UUID, account_id: uuid.UUID) -> Account:
    account = db.scalar(
        select(Account)
        .where(Account.id == account_id, Account.user_id == user_id)
        .with_for_update()
    )
    if account is None:
        raise HTTPException(404, "That account no longer exists. Reload the page.")
    return account


def _only_own(account: Account, message: str) -> None:
    if account.connection_id is not None:
        raise HTTPException(409, message)


def _same_provider(institution: str, account: Account) -> bool:
    """Whether the account belongs to this provider, also when its name was typed in."""
    wanted = place(account.id, institution, None, None)
    given = place(account.id, account.institution, None, None)
    return any(term in given.terms for term in wanted.terms)


def _save(db: Session, account: Account, statement: Statement, flip: bool) -> ImportOut:
    keys = {f"{account.id}:{line.key}": line for line in statement.lines}
    here = {
        row.provider_transaction_id: row
        for row in db.execute(
            select(
                Transaction.provider_transaction_id,
                Transaction.date,
                Transaction.name,
                Transaction.merchant_name.label("merchant"),
                Transaction.amount,
                Transaction.currency,
                Transaction.category,
                Transaction.category_detail.label("detail"),
                Transaction.pending,
                Transaction.paid_from,
            ).where(Transaction.account_id == account.id)
        )
    }
    new = {key: line for key, line in keys.items() if key not in here}
    if len(here) + len(new) > MOST_TRANSACTIONS:
        raise HTTPException(409, f"An account can hold {MOST_TRANSACTIONS:,} transactions.")

    currency = statement.currency
    # The first file, or one that corrects everything there is.
    if here.keys() <= keys.keys():
        account.currency = currency
    gone = ({f"{account.id}:{key}" for key in statement.gone} & here.keys()) - keys.keys()
    if gone:
        db.execute(
            delete(Transaction).where(
                Transaction.account_id == account.id,
                Transaction.provider_transaction_id.in_(gone),
            )
        )
    # Rows that are here already are written again, because a pending one can be done by now.
    upsert(
        db,
        Transaction,
        "provider_transaction_id",
        [
            {
                "id": uuid.uuid4(),
                "user_id": account.user_id,
                "account_id": account.id,
                "provider_transaction_id": key,
                "date": line.date,
                "name": line.name,
                "merchant_name": line.merchant,
                "amount": line.amount,
                "currency": line.currency,
                "category": line.category,
                "category_detail": line.detail,
                "pending": line.pending,
                "paid_from": line.paid_from,
            }
            for key, line in keys.items()
        ],
    )
    apply_category_rules(db, account.user_id, list(keys))
    _update_balance(account, statement, keys, here, gone)
    db.flush()
    rematch(db, account.user_id)

    saved = select(Transaction.id, Transaction.provider_transaction_id).where(
        Transaction.account_id == account.id
    )
    ids = {row.id for row in db.execute(saved) if row.provider_transaction_id in new}
    matches: Counter[str] = Counter()
    for match in db.scalars(select(Match).where(Match.user_id == account.user_id)):
        if match.first_id in ids or match.second_id in ids:
            matches["unsure" if match.status == "unsure" else match.kind] += 1
    counted = [line.amount for line in new.values() if line.currency == currency]
    zero = Decimal("0.00")
    return ImportOut(
        institution=statement.institution,
        first_date=min(line.date for line in statement.lines),
        last_date=max(line.date for line in statement.lines),
        added=len(new),
        already_here=len(keys) - len(new),
        changed=sum(_differs(here[key], line) for key, line in keys.items() if key in here),
        removed=len(gone),
        flipped=flip,
        day_first=statement.day_first,
        dates_unclear=statement.dates_unclear,
        left_out=[
            LeftOutOut(reason=reason, count=count)
            for reason, count in statement.left_out.most_common()
        ],
        currency=currency,
        money_in=-sum((amount for amount in counted if amount < 0), zero),
        money_out=sum((amount for amount in counted if amount > 0), zero),
        balance=account.current_balance,
        balance_date=account.balance_date,
        transfers=matches["transfer"],
        duplicates=matches["duplicate"],
        to_check=matches["unsure"],
        same_as=_same_account(db, account, list(new.values())),
    )


def _differs(row: Row, line: Line) -> bool:
    names = ("date", "name", "merchant", "amount", "currency", "category", "detail", "pending")
    return any(getattr(row, name) != getattr(line, name) for name in names)


def _update_balance(
    account: Account,
    statement: Statement,
    lines: Mapping[str, Line],
    here: Mapping[str, Row],
    gone: Collection[str],
) -> None:
    """Follow the file's balance, or move the typed one along with what happened since."""
    known = account.balance_date
    # PayPal keeps a balance in each currency, and only one of them is this account's.
    if found := statement.balances.get(account.currency):
        if known is None or found.date >= known:
            account.current_balance = found.after
            account.balance_date = account.balance_includes = found.date
        return
    if account.current_balance is None or known is None:
        return
    includes = account.balance_includes or known

    def moves(line: Line | Row) -> bool:
        return (
            line.date > includes
            and not line.pending
            and not line.paid_from
            and line.currency == account.currency
        )

    # What the rows did to the balance before this file is taken back, so that one that was
    # pending, or had the wrong sign, ends up in it exactly once.
    before = [here[key] for key in {*lines, *gone} & here.keys() if moves(here[key])]
    after = [line for line in lines.values() if moves(line)]
    change = sum(line.amount for line in after) - sum(row.amount for row in before)
    if change:
        account.current_balance += change if account.type == "credit" else -change
    account.balance_date = max([known, *(line.date for line in after)])


def _same_account(db: Session, account: Account, new: list[Line]) -> str | None:
    """The name of another account that already has most of these transactions."""
    items, places = load(db, account.user_id)
    there: dict[uuid.UUID, list[tuple[dt.date, Decimal]]] = {}
    for item in items:
        if item.account_id != account.id and can_be_same(
            places[item.account_id], places[account.id]
        ):
            there.setdefault(item.account_id, []).append((item.date, item.amount))
    lines = [(line.date, line.amount) for line in new]
    for other_id, rows in there.items():
        if is_same_account(shared_lines(lines, rows), len(lines)):
            return db.scalar(select(Account.name).where(Account.id == other_id))
    return None
