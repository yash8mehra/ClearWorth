"""Where bank data comes from: Plaid, or a built-in demo bank that needs no keys."""

import datetime as dt
import random
import uuid
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Protocol

import httpx
from plaid.client import Plaid
from plaid.core.api_error import ApiError
from plaid.environment import PlaidEnvironment

from app.config import get_settings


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
    def create_link_token(self, user_id: uuid.UUID) -> str: ...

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
            environment=PlaidEnvironment.SANDBOX,
            client_id=settings.plaid_client_id,
            secret=settings.plaid_secret.get_secret_value(),
            timeout=30,
            httpx_client=httpx_client,
        )

    def create_link_token(self, user_id: uuid.UUID) -> str:
        with _plaid_errors():
            response = self._client.link.create_token(
                client_name="ClearWorth",
                language="en",
                country_codes=["US"],
                user={"client_user_id": str(user_id)},
                products=["transactions"],
                transactions={"days_requested": 730},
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


_DEMO_PURCHASES = [
    # name, category, lowest and highest amount, chance on any day
    ("Harvest Market", "FOOD_AND_DRINK", 18, 95, 0.35),
    ("Copper Kettle Coffee", "FOOD_AND_DRINK", 4, 9, 0.5),
    ("Noodle House", "FOOD_AND_DRINK", 12, 38, 0.25),
    ("City Transit", "TRANSPORTATION", 3, 6, 0.4),
    ("Northside Fuel", "TRANSPORTATION", 28, 55, 0.1),
    ("Paper & Pine Books", "GENERAL_MERCHANDISE", 9, 45, 0.08),
    ("Corner Pharmacy", "MEDICAL", 6, 40, 0.07),
    ("Riverside Cinema", "ENTERTAINMENT", 13, 30, 0.05),
]
_DEMO_MONTHLY = {
    # day of the month: name, category, amount, account
    1: ("Maple Street Apartments", "RENT_AND_UTILITIES", "1250.00", "checking"),
    5: ("Streamly", "ENTERTAINMENT", "15.99", "card"),
    12: ("Brightline Internet", "RENT_AND_UTILITIES", "59.00", "checking"),
    18: ("Peak Fitness", "PERSONAL_CARE", "34.00", "card"),
}


class DemoProvider:
    """Invents a steady 180-day history, then a few new transactions for each new day.

    The cursor is the last date returned, and a day's transactions depend only on the
    connection and the date, so repeated syncs agree with each other.
    """

    HISTORY_DAYS = 180
    DAYS_PER_PAGE = 30

    def create_link_token(self, user_id: uuid.UUID) -> str:
        return "demo"

    def exchange_public_token(self, public_token: str) -> tuple[str, str]:
        item_id = f"demo-{uuid.uuid4()}"
        return f"access-{item_id}", item_id

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage:
        today = dt.datetime.now(dt.UTC).date()
        last = (
            dt.date.fromisoformat(cursor)
            if cursor
            else today - dt.timedelta(days=self.HISTORY_DAYS)
        )
        end = min(last + dt.timedelta(days=self.DAYS_PER_PAGE), today)
        days = [last + dt.timedelta(days=n) for n in range(1, (end - last).days + 1)]
        return SyncPage(
            next_cursor=max(last, end).isoformat(),
            has_more=end < today,
            history_complete=True,
            accounts=self._accounts(access_token),
            upserts=[item for day in days for item in self._day(access_token, day)],
        )

    def remove(self, access_token: str) -> None:
        return None

    def _accounts(self, token: str) -> list[BankAccount]:
        return [
            BankAccount(
                f"{token}-checking", "Everyday Checking", "4821", "depository", "checking",
                Decimal("3184.27"), Decimal("3092.11"), "USD",
            ),
            BankAccount(
                f"{token}-card", "Rewards Card", "7730", "credit", "credit card",
                Decimal("462.80"), Decimal("4537.20"), "USD",
            ),
        ]  # fmt: skip

    def _day(self, token: str, day: dt.date) -> list[BankTransaction]:
        rng = random.Random(f"{token}{day}")  # noqa: S311 (sample data, not a secret)
        found = [
            (name, category, Decimal(rng.randint(low * 100, high * 100)) / 100, "card")
            for name, category, low, high, chance in _DEMO_PURCHASES
            if rng.random() < chance
        ]
        if day.day in _DEMO_MONTHLY:
            name, category, amount, account = _DEMO_MONTHLY[day.day]
            found.append((name, category, Decimal(amount), account))
        if day.day in (15, 28):
            found.append(("Lakeside Studio Payroll", "INCOME", Decimal("-1840.00"), "checking"))
        return [
            BankTransaction(
                id=f"{token}-{day}-{n}",
                account_id=f"{token}-{account}",
                date=day,
                name=name,
                merchant_name=name,
                amount=amount,
                currency="USD",
                category=category,
                category_detail=None,
                pending=False,
            )
            for n, (name, category, amount, account) in enumerate(found)
        ]


def get_provider(name: str) -> BankProvider:
    if name == "demo":
        return DemoProvider()
    if not get_settings().plaid_client_id:
        raise BankError("PLAID_KEYS_MISSING")
    return PlaidProvider()
