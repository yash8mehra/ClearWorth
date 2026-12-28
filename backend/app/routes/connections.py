import datetime as dt
import logging
import uuid
from decimal import Decimal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, update

from app.bank import BankError, get_provider
from app.config import get_settings
from app.db import user_session
from app.fields import PlainText
from app.models import Account, BankConnection, Goal
from app.queue import enqueue_sync
from app.routes.auth import CurrentUser
from app.security import decrypt_token, encrypt_token, limit_attempts

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/connections", tags=["bank connections"])

# The provider no longer knows the token, so there is nothing left to revoke.
ALREADY_REMOVED = {"ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"}

# Every connection costs storage, and every sync costs a call to the bank.
MOST_CONNECTIONS = 10
CONNECTS_PER_HOUR = 20
SYNCS_PER_HOUR = 30


class AccountOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    mask: str | None
    type: str
    subtype: str | None
    current_balance: Decimal | None
    currency: str | None


class ConnectionOut(BaseModel):
    id: uuid.UUID
    institution_name: str
    status: str
    last_synced_at: dt.datetime | None
    accounts: list[AccountOut]


class ConnectionsOut(BaseModel):
    provider: str
    connections: list[ConnectionOut]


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
            select(Account).where(Account.user_id == user.id).order_by(Account.name)
        ).all()
    return ConnectionsOut(
        provider=get_settings().bank_provider,
        connections=[
            ConnectionOut(
                id=connection.id,
                institution_name=connection.institution_name,
                status=connection.status,
                last_synced_at=connection.last_synced_at,
                accounts=[
                    AccountOut.model_validate(account)
                    for account in accounts
                    if account.connection_id == connection.id
                ],
            )
            for connection in connections
        ],
    )


@router.post("/link-token")
def create_link_token(user: CurrentUser) -> LinkTokenOut:
    limit_attempts("link", str(user.id), limit=CONNECTS_PER_HOUR, window_seconds=3600)
    try:
        token = get_provider(get_settings().bank_provider).create_link_token(user.id)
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
    provider = get_settings().bank_provider
    try:
        access_token, item_id = get_provider(provider).exchange_public_token(body.public_token)
    except BankError as error:
        raise _bank_unavailable(error) from None
    connection = BankConnection(
        id=uuid.uuid4(),
        user_id=user.id,
        provider=provider,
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


@router.post("/{connection_id}/sync", status_code=202)
def sync_now(connection_id: uuid.UUID, user: CurrentUser) -> None:
    limit_attempts("sync", str(user.id), limit=SYNCS_PER_HOUR, window_seconds=3600)
    with user_session(user.id) as db:
        connection = _find(db, user.id, connection_id)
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


@router.delete("/{connection_id}", status_code=204)
def disconnect(connection_id: uuid.UUID, user: CurrentUser) -> None:
    """Revoke access at the bank, then delete the connection and everything from it."""
    with user_session(user.id) as db:
        connection = _find(db, user.id, connection_id)
    end_bank_access(connection)
    with user_session(user.id) as db:
        # Goals outlive the account they follow, so they keep its last balance.
        db.execute(
            update(Goal)
            .where(
                Goal.account_id == Account.id,
                Goal.user_id == user.id,
                Account.connection_id == connection_id,
                Account.current_balance.is_not(None),
            )
            .values(saved=func.greatest(Account.current_balance, 0))
            .execution_options(synchronize_session=False)
        )
        db.delete(_find(db, user.id, connection_id))
