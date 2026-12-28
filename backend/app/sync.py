"""Copy accounts and transactions from the bank into the database."""

import datetime as dt
import uuid
from dataclasses import dataclass

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.bank import BankAccount, BankError, BankProvider, BankTransaction, SyncPage, get_provider
from app.db import system_session, user_session
from app.matching import lock, match_id, rematch
from app.models import Account, BankConnection, CategoryRule, Match, Transaction
from app.security import decrypt_token

MUTATED_WHILE_PAGING = "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"
MAX_PAGING_RESTARTS = 3


def sync_connection(connection_id: uuid.UUID) -> bool:
    """Apply everything new since the last sync. Return whether the history is complete.

    The bank is called before the write transaction starts, so no lock is held during
    network calls. The cursor is checked again under a row lock: if another sync moved it
    in the meantime, that sync has already saved these changes and this one is dropped.
    """
    with system_session() as db:
        connection = db.get(BankConnection, connection_id)
    if connection is None:
        return True  # Disconnected while the job was waiting.

    pages = _fetch_pages(
        get_provider(connection.provider),
        decrypt_token(connection.access_token_encrypted),
        connection.sync_cursor,
    )
    complete = pages[-1].history_complete

    with user_session(connection.user_id) as db:
        # Before any row is locked, like everything else that changes transactions. In another
        # order, a sync and a category change could wait for each other.
        lock(db, connection.user_id)
        locked = db.scalar(
            select(BankConnection).where(BankConnection.id == connection_id).with_for_update()
        )
        if locked is None:
            return True
        if locked.sync_cursor != connection.sync_cursor:
            return complete

        _save(db, locked, pages)
        rematch(db, connection.user_id)
        # Plaid sends an empty cursor until the first transactions are ready.
        locked.sync_cursor = pages[-1].next_cursor or None
        locked.last_synced_at = dt.datetime.now(dt.UTC)
        locked.status = "ok" if complete else "syncing"
    return complete


def set_status(connection_id: uuid.UUID, status: str) -> None:
    with system_session() as db:
        db.execute(
            update(BankConnection).where(BankConnection.id == connection_id).values(status=status)
        )


def _fetch_pages(provider: BankProvider, token: str, start_cursor: str | None) -> list[SyncPage]:
    for _ in range(MAX_PAGING_RESTARTS):
        pages: list[SyncPage] = []
        cursor = start_cursor
        try:
            while not pages or pages[-1].has_more:
                pages.append(provider.sync_page(token, cursor))
                cursor = pages[-1].next_cursor
            return pages
        except BankError as error:
            # The data changed between pages. Plaid requires starting over from the first
            # page's cursor, because the pages already read may be out of date.
            if error.code != MUTATED_WHILE_PAGING:
                raise
    raise BankError(MUTATED_WHILE_PAGING, retryable=True)


def _save(db: Session, connection: BankConnection, pages: list[SyncPage]) -> None:
    accounts: dict[str, BankAccount] = {}
    transactions: dict[str, BankTransaction] = {}
    removed: set[str] = set()
    for page in pages:
        accounts |= {account.id: account for account in page.accounts}
        for item in page.upserts:
            transactions[item.id] = item
            removed.discard(item.id)
        for item_id in page.removed_ids:
            transactions.pop(item_id, None)
            removed.add(item_id)

    if accounts:
        upsert(
            db,
            Account,
            "provider_account_id",
            [
                {
                    "id": uuid.uuid4(),
                    "user_id": connection.user_id,
                    "connection_id": connection.id,
                    "provider_account_id": account.id,
                    "name": account.name,
                    "mask": account.mask,
                    "type": account.type,
                    "subtype": account.subtype,
                    "current_balance": account.current_balance,
                    "available_balance": account.available_balance,
                    "currency": account.currency,
                }
                for account in accounts.values()
            ],
        )

    # Read before the pending transactions are deleted.
    fixes = _pending_fixes(db, connection, list(transactions.values()))
    answers = _pending_answers(db, connection, list(transactions.values()))
    if removed:
        db.execute(delete(Transaction).where(Transaction.provider_transaction_id.in_(removed)))

    if transactions:
        account_ids = dict(
            db.execute(
                select(Account.provider_account_id, Account.id).where(
                    Account.connection_id == connection.id
                )
            ).all()
        )
        upsert(
            db,
            Transaction,
            "provider_transaction_id",
            [
                {
                    "id": uuid.uuid4(),
                    "user_id": connection.user_id,
                    "account_id": account_ids[item.account_id],
                    "provider_transaction_id": item.id,
                    "date": item.date,
                    "name": item.name,
                    "merchant_name": item.merchant_name,
                    "amount": item.amount,
                    "currency": item.currency,
                    "category": item.category,
                    "category_detail": item.category_detail,
                    "pending": item.pending,
                }
                for item in transactions.values()
            ],
        )
        for item_id, category in fixes.items():
            db.execute(
                update(Transaction)
                .where(
                    Transaction.provider_transaction_id == item_id,
                    Transaction.own_category.is_(None),
                )
                .values(own_category=category)
            )
        apply_category_rules(db, connection.user_id, list(transactions))
        _keep_answers(db, connection, answers)


def _pending_fixes(
    db: Session, connection: BankConnection, items: list[BankTransaction]
) -> dict[str, str]:
    """Categories the user gave to pending transactions, by the id of the one replacing each."""
    replaced = {item.pending_id: item.id for item in items if item.pending_id}
    if not replaced:
        return {}
    found = db.execute(
        select(Transaction.provider_transaction_id, Transaction.own_category).where(
            Transaction.user_id == connection.user_id,
            Transaction.provider_transaction_id.in_(replaced),
            Transaction.own_category.is_not(None),
        )
    ).all()
    return {replaced[pending_id]: category for pending_id, category in found}


@dataclass(frozen=True)
class _Answer:
    """What the user said about a pair with a pending transaction in it."""

    kind: str
    status: str
    # Our own id, or the bank's id of the transaction that replaces the pending one.
    first: uuid.UUID | str
    second: uuid.UUID | str


def _pending_answers(
    db: Session, connection: BankConnection, items: list[BankTransaction]
) -> list[_Answer]:
    posted = {item.pending_id: item for item in items if item.pending_id}
    if not posted:
        return []
    pending = db.execute(
        select(Transaction.id, Transaction.provider_transaction_id, Transaction.amount).where(
            Transaction.user_id == connection.user_id,
            Transaction.provider_transaction_id.in_(posted),
        )
    ).all()
    # With a tip added, for example, it is no longer the amount that the user was asked about.
    replaced = {
        row.id: posted[row.provider_transaction_id].id
        for row in pending
        if posted[row.provider_transaction_id].amount == row.amount
    }
    matches = db.scalars(
        select(Match).where(
            Match.user_id == connection.user_id,
            Match.status.in_(["confirmed", "rejected"]),
            or_(Match.first_id.in_(replaced), Match.second_id.in_(replaced)),
        )
    )
    return [
        _Answer(
            match.kind,
            match.status,
            replaced.get(match.first_id, match.first_id),
            replaced.get(match.second_id, match.second_id),
        )
        for match in matches
    ]


def _keep_answers(db: Session, connection: BankConnection, answers: list[_Answer]) -> None:
    def find(side: uuid.UUID | str) -> uuid.UUID | None:
        column = (
            Transaction.id if isinstance(side, uuid.UUID) else Transaction.provider_transaction_id
        )
        return db.scalar(
            select(Transaction.id).where(Transaction.user_id == connection.user_id, column == side)
        )

    for answer in answers:
        sides = [find(answer.first), find(answer.second)]
        # The other side can be gone since, when the bank took it back.
        if None in sides:
            continue
        db.execute(
            insert(Match)
            .values(
                id=match_id(*sides),
                user_id=connection.user_id,
                kind=answer.kind,
                status=answer.status,
                first_id=sides[0],
                second_id=sides[1],
            )
            .on_conflict_do_nothing()
        )


def apply_category_rules(db: Session, user_id: uuid.UUID, saved: list[str]) -> None:
    """Give new transactions the category the user already picked for their merchant."""
    db.execute(
        update(Transaction)
        .where(
            Transaction.provider_transaction_id.in_(saved),
            Transaction.own_category.is_(None),
            CategoryRule.user_id == user_id,
            Transaction.user_id == user_id,
            CategoryRule.merchant == func.coalesce(Transaction.merchant_name, Transaction.name),
        )
        .values(own_category=CategoryRule.category)
        .execution_options(synchronize_session=False)
    )


def upsert(db: Session, model: type, key: str, rows: list[dict]) -> None:
    """Insert rows, updating the ones already saved, so a repeated sync changes nothing."""
    statement = insert(model.__table__)
    keep = {"id", "user_id", key}
    changes = {name: statement.excluded[name] for name in rows[0] if name not in keep}
    db.connection().execute(
        statement.on_conflict_do_update(index_elements=[key], set_=changes), rows
    )
