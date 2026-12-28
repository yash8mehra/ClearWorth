"""Where bank data comes from: Plaid."""

import datetime as dt
import uuid
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Protocol

import httpx
from plaid.client import Plaid
from plaid.core.api_error import ApiError
from plaid.core.parse_error import ParsingError
from plaid.environment import PlaidEnvironment

from app.config import get_settings

# How a connection's row names the provider it came from.
# Rows from before real banks say "plaid". They hold test data that Plaid no longer updates here.
PLAID = "plaid_production"


class BankError(Exception):
    def __init__(self, code: str, *, retryable: bool = False) -> None:
        super().__init__(code)
        self.code = code
        self.retryable = retryable


@dataclass(frozen=True)
class BankAccount:
    id: str
    name: str
    mask: str | None
    type: str
    subtype: str | None
    current_balance: Decimal | None
    available_balance: Decimal | None
    currency: str | None


@dataclass(frozen=True)
class BankTransaction:
    id: str
    account_id: str
    date: dt.date
    name: str
    merchant_name: str | None
    amount: Decimal
    currency: str | None
    category: str | None
    category_detail: str | None
    pending: bool
    # The pending transaction that this one replaces, if the bank matched them.
    pending_id: str | None = None


@dataclass(frozen=True)
class SyncPage:
    next_cursor: str
    has_more: bool
    # False while the bank is still preparing the transaction history.
    history_complete: bool
    accounts: list[BankAccount] = field(default_factory=list)
    # Added and modified transactions. Both are saved the same way.
    upserts: list[BankTransaction] = field(default_factory=list)
    removed_ids: list[str] = field(default_factory=list)


class BankProvider(Protocol):
    def create_link_token(self, user_id: uuid.UUID, access_token: str | None = None) -> str:
        """Open the bank's sign-in for a new connection, or again for the one with this token."""
        ...

    def exchange_public_token(self, public_token: str) -> tuple[str, str]:
        """Return the access token and the provider's id for the connection."""
        ...

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage: ...

    def remove(self, access_token: str) -> None: ...


def _money(value: float | None) -> Decimal | None:
    return None if value is None else Decimal(str(value)).quantize(Decimal("0.01"))


class PlaidProvider:
    def __init__(self, httpx_client: httpx.Client | None = None) -> None:
        settings = get_settings()
        self._client = Plaid(
            environment=PlaidEnvironment.PRODUCTION,
            client_id=settings.plaid_client_id,
            secret=settings.plaid_production_secret.get_secret_value(),
            timeout=30,
            httpx_client=httpx_client,
        )

    def create_link_token(self, user_id: uuid.UUID, access_token: str | None = None) -> str:
        # Plaid wants no products when it repairs a connection, which already has them.
        purpose = (
            {"access_token": access_token}
            if access_token
            else {"products": ["transactions"], "transactions": {"days_requested": 730}}
        )
        with _plaid_errors():
            response = self._client.link.create_token(
                client_name="ClearWorth",
                language="en",
                country_codes=["US"],
                user={"client_user_id": str(user_id)},
                **purpose,
            )
        return response.link_token

    def exchange_public_token(self, public_token: str) -> tuple[str, str]:
        with _plaid_errors():
            response = self._client.item.exchange_public_token(public_token=public_token)
        return response.access_token, response.item_id

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage:
        # Plaid rejects a null cursor, so the first call leaves it out.
        position = {"cursor": cursor} if cursor else {}
        with _plaid_errors():
            page = self._client.transactions.sync(access_token=access_token, count=500, **position)
        return SyncPage(
            next_cursor=page.next_cursor,
            has_more=page.has_more,
            history_complete=page.transactions_update_status == "HISTORICAL_UPDATE_COMPLETE",
            accounts=[
                BankAccount(
                    id=account.account_id,
                    name=account.name,
                    mask=account.mask,
                    type=account.type,
                    subtype=account.subtype,
                    current_balance=_money(account.balances.current),
                    available_balance=_money(account.balances.available),
                    currency=account.balances.iso_currency_code,
                )
                for account in page.accounts
            ],
            upserts=[
                BankTransaction(
                    id=item.transaction_id,
                    account_id=item.account_id,
                    date=item.date,
                    name=item.name,
                    merchant_name=item.merchant_name,
                    amount=_money(item.amount),
                    currency=item.iso_currency_code,
                    category=category.primary if category else None,
                    category_detail=category.detailed if category else None,
                    pending=item.pending,
                    pending_id=item.pending_transaction_id,
                )
                for item in [*page.added, *page.modified]
                for category in [item.personal_finance_category]
            ],
            removed_ids=[item.transaction_id for item in page.removed],
        )

    def remove(self, access_token: str) -> None:
        with _plaid_errors():
            self._client.item.remove(access_token=access_token)


class _plaid_errors:  # noqa: N801 (used like a function)
    """Turn SDK errors into BankError, which carries only a code that is safe to log."""

    def __enter__(self) -> None:
        return None

    def __exit__(self, exc_type, exc, traceback) -> None:
        if isinstance(exc, httpx.HTTPError):
            raise BankError("NETWORK_ERROR", retryable=True) from None
        if isinstance(exc, ApiError):
            code = getattr(exc.body, "error_code", None) or f"HTTP_{exc.status_code}"
            retryable = exc.status_code == 429 or (exc.status_code or 500) >= 500
            raise BankError(code, retryable=retryable) from None
        if isinstance(exc, ParsingError):
            # Its text is the whole reply, with the transactions in it.
            raise BankError("UNREADABLE_REPLY") from None


def get_provider(name: str) -> BankProvider:
    # Connections made with a provider that ClearWorth no longer has can still be in the database.
    if name != PLAID:
        raise BankError("PROVIDER_REMOVED")
    if not get_settings().can_connect_banks:
        raise BankError("PLAID_KEYS_MISSING")
    return PlaidProvider()
