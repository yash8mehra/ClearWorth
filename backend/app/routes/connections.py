import datetime as dt
import logging
import uuid
from decimal import Decimal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import ColumnElement, func, select, update
from sqlalchemy.orm import Session

from app.bank import PLAID, BankError, get_provider
from app.config import get_settings
from app.db import user_session
from app.fields import PlainText
from app.matching import lock, rematch
from app.models import Account, BankConnection, Goal, Transaction
from app.queue import enqueue_sync
from app.routes.auth import CurrentUser
from app.security import decrypt_token, encrypt_token, limit_attempts

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/connections", tags=["bank connections"])

# The provider no longer knows the token, or is gone itself, so there is nothing left to revoke.
ALREADY_REMOVED = {"ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN", "PROVIDER_REMOVED"}

# Every connection costs storage, and every sync costs a call to the bank.
MOST_CONNECTIONS = 10
CONNECTS_PER_HOUR = 20
SYNCS_PER_HOUR = 30


class AccountOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    # The bank's own name for it, to go back to.
    bank_name: str
    # personal or business
    purpose: str
    # Such as PayPal. Null for an account that came with a bank connection.
    institution: str | None
    mask: str | None
    type: str
    subtype: str | None
    current_balance: Decimal | None
    # The day an added account's balance is from.
    balance_date: dt.date | None
    currency: str | None
    # What is saved for it, so that a gap between two files can be seen.
    transactions: int = 0
    first_date: dt.date | None = None
    last_date: dt.date | None = None


class ConnectionOut(BaseModel):
    id: uuid.UUID
    institution_name: str
    # As in the database, or retired when its provider is gone and it can't update any more.
    status: str
    last_synced_at: dt.datetime | None
    accounts: list[AccountOut]


class ConnectionsOut(BaseModel):
    # Whether a bank can be connected here, which takes Plaid's keys.
    can_connect: bool
    connections: list[ConnectionOut]
    # Accounts that the user added and fills from files.
    own_accounts: list[AccountOut]


class LinkTokenOut(BaseModel):
    link_token: str


class ConnectIn(BaseModel):
    public_token: PlainText = Field(max_length=300)
    institution_name: PlainText = Field(min_length=1, max_length=120)


class ConnectedOut(BaseModel):
    id: uuid.UUID


def _bank_unavailable(error: BankError) -> HTTPException:
    logger.warning("Bank provider request failed: %s", error.code)
    return HTTPException(502, "The bank service didn't respond as expected. Try again.")


@router.get("")
def list_connections(user: CurrentUser) -> ConnectionsOut:
    with user_session(user.id) as db:
        connections = db.scalars(
            select(BankConnection)
            .where(BankConnection.user_id == user.id)
            .order_by(BankConnection.created_at)
        ).all()
        accounts = db.scalars(
            select(Account).where(Account.user_id == user.id).order_by(Account.name, Account.id)
        ).all()
        saved = {
            row.account_id: {
                "transactions": row.count,
                "first_date": row.first,
                "last_date": row.last,
            }
            for row in db.execute(
                select(
                    Transaction.account_id,
                    func.count().label("count"),
                    func.min(Transaction.date).label("first"),
                    func.max(Transaction.date).label("last"),
                )
                .where(Transaction.user_id == user.id)
                .group_by(Transaction.account_id)
            )
        }

    def out(account: Account) -> AccountOut:
        return AccountOut.model_validate(account).model_copy(update=saved.get(account.id, {}))

    return ConnectionsOut(
        can_connect=get_settings().can_connect_banks,
        connections=[
            ConnectionOut(
                id=connection.id,
                institution_name=connection.institution_name,
                status=connection.status if connection.provider == PLAID else "retired",
                last_synced_at=connection.last_synced_at,
                accounts=[
                    out(account) for account in accounts if account.connection_id == connection.id
                ],
            )
            for connection in connections
        ],
        own_accounts=[out(account) for account in accounts if account.connection_id is None],
    )


@router.post("/link-token")
def create_link_token(user: CurrentUser) -> LinkTokenOut:
    limit_attempts("link", str(user.id), limit=CONNECTS_PER_HOUR, window_seconds=3600)
    try:
        token = get_provider(PLAID).create_link_token(user.id)
    except BankError as error:
        raise _bank_unavailable(error) from None
    return LinkTokenOut(link_token=token)


@router.post("", status_code=201)
def connect(body: ConnectIn, user: CurrentUser) -> ConnectedOut:
    limit_attempts("connect", str(user.id), limit=CONNECTS_PER_HOUR, window_seconds=3600)
    # Checked first, because the bank keeps a connection open once the token is exchanged.
    with user_session(user.id) as db:
        count = db.scalar(
            select(func.count())
            .select_from(BankConnection)
            .where(BankConnection.user_id == user.id)
        )
    if count >= MOST_CONNECTIONS:
        raise HTTPException(
            409, f"You can connect {MOST_CONNECTIONS} banks. Disconnect one to add another."
        )
    try:
        access_token, item_id = get_provider(PLAID).exchange_public_token(body.public_token)
    except BankError as error:
        raise _bank_unavailable(error) from None
    connection = BankConnection(
        id=uuid.uuid4(),
        user_id=user.id,
        provider=PLAID,
        provider_item_id=item_id,
        access_token_encrypted=encrypt_token(access_token),
        institution_name=body.institution_name,
        status="syncing",
    )
    with user_session(user.id) as db:
        db.add(connection)
    # Queued after the commit, so the worker is sure to find the row.
    enqueue_sync(connection.id)
    return ConnectedOut(id=connection.id)


def _find(db, user_id: uuid.UUID, connection_id: uuid.UUID) -> BankConnection:
    connection = db.scalar(
        select(BankConnection).where(
            BankConnection.id == connection_id, BankConnection.user_id == user_id
        )
    )
    if connection is None:
        raise HTTPException(404, "Bank connection not found.")
    return connection


@router.post("/{connection_id}/link-token")
def create_repair_token(connection_id: uuid.UUID, user: CurrentUser) -> LinkTokenOut:
    """Sign in to the same connection again. Its access token stays the same, so nothing is
    exchanged afterwards, and Plaid doesn't count it as another connection."""
    limit_attempts("link", str(user.id), limit=CONNECTS_PER_HOUR, window_seconds=3600)
    with user_session(user.id) as db:
        connection = _find(db, user.id, connection_id)
    try:
        token = get_provider(connection.provider).create_link_token(
            user.id, decrypt_token(connection.access_token_encrypted)
        )
    except BankError as error:
        raise _bank_unavailable(error) from None
    return LinkTokenOut(link_token=token)


@router.post("/{connection_id}/sync", status_code=202)
def sync_now(connection_id: uuid.UUID, user: CurrentUser) -> None:
    limit_attempts("sync", str(user.id), limit=SYNCS_PER_HOUR, window_seconds=3600)
    with user_session(user.id) as db:
        connection = _find(db, user.id, connection_id)
        if connection.provider != PLAID:
            raise HTTPException(409, "This bank no longer updates.")
        if connection.status == "syncing":
            return
        connection.status = "syncing"
    enqueue_sync(connection_id)


def end_bank_access(connection: BankConnection) -> None:
    """Tell the bank provider that ClearWorth may no longer read this connection."""
    try:
        get_provider(connection.provider).remove(decrypt_token(connection.access_token_encrypted))
    except BankError as error:
        if error.code not in ALREADY_REMOVED:
            raise _bank_unavailable(error) from None


def keep_goal_balances(db: Session, user_id: uuid.UUID, accounts: ColumnElement[bool]) -> None:
    """Goals outlive the account they follow, so they keep its last balance."""
    db.execute(
        update(Goal)
        .where(
            Goal.account_id == Account.id,
            Goal.user_id == user_id,
            Account.user_id == user_id,
            accounts,
            Account.current_balance.is_not(None),
        )
        .values(saved=func.greatest(Account.current_balance, 0))
        .execution_options(synchronize_session=False)
    )


@router.delete("/{connection_id}", status_code=204)
def disconnect(connection_id: uuid.UUID, user: CurrentUser) -> None:
    """Revoke access at the bank, then delete the connection and everything from it."""
    with user_session(user.id) as db:
        connection = _find(db, user.id, connection_id)
    end_bank_access(connection)
    with user_session(user.id) as db:
        lock(db, user.id)
        keep_goal_balances(db, user.id, Account.connection_id == connection_id)
        db.delete(_find(db, user.id, connection_id))
        db.flush()
        # A line that was matched with one of these transactions counts by itself again.
        rematch(db, user.id)
