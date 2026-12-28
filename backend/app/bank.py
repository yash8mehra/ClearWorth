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
    12: ("Brightline Internet", "RENT_AND_UTILITIES", "59.00", "checking"),
}
_DEMO_SUBSCRIPTIONS = {
    # day of the month: name, category, price in 2024, yearly rise, month it rises in
    5: ("Streamly", "ENTERTAINMENT", "11.99", "2.00", 11),
    9: ("Boxwood Cloud Storage", "GENERAL_SERVICES", "3.99", "1.00", 7),
    18: ("Peak Fitness", "PERSONAL_CARE", "30.00", "2.00", 3),
}
# One more purchase in the busier months, with the lowest and highest amount.
_DEMO_SEASONS = {
    (7, 6): ("Skylark Airlines", "TRAVEL", 240, 420),
    (7, 19): ("Harbor Inn", "TRAVEL", 180, 330),
    (10, 21): ("Alder Dental", "MEDICAL", 90, 160),
    (12, 9): ("Wren & Co Gifts", "GENERAL_MERCHANDISE", 60, 140),
    (12, 17): ("Wren & Co Gifts", "GENERAL_MERCHANDISE", 60, 140),
}
_DEMO_CARD_PAID_ON = 25
_DEMO_STATEMENT_ENDS_ON = 21


def demo_today() -> dt.date:
    """The earliest date anywhere, so no visitor sees transactions from their tomorrow."""
    return (dt.datetime.now(dt.UTC) - dt.timedelta(hours=12)).date()


def _days(first: dt.date, last: dt.date) -> list[dt.date]:
    return [first + dt.timedelta(days=n) for n in range((last - first).days + 1)]


class DemoProvider:
    """Invents two years of history, then a few new transactions for each new day.

    The cursor is the last date returned, and a day's transactions depend only on the
    connection and the date, so repeated syncs agree with each other. The balances are added
    up from the same transactions. The connection's id holds the date it starts from.
    """

    HISTORY_DAYS = 730
    DAYS_PER_PAGE = 60
    OPENING_CHECKING = Decimal("2650.00")
    OPENING_SAVINGS = Decimal("4200.00")

    def create_link_token(self, user_id: uuid.UUID) -> str:
        return "demo"

    def exchange_public_token(self, public_token: str) -> tuple[str, str]:
        start = demo_today() - dt.timedelta(days=self.HISTORY_DAYS)
        item_id = f"demo-{start:%Y%m%d}-{uuid.uuid4()}"
        return f"access-{item_id}", item_id

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage:
        today = demo_today()
        start = self._start(access_token, today)
        last = dt.date.fromisoformat(cursor) if cursor else start
        end = min(last + dt.timedelta(days=self.DAYS_PER_PAGE), today)
        has_more = end < today
        return SyncPage(
            next_cursor=max(last, end).isoformat(),
            has_more=has_more,
            history_complete=True,
            # The balances take the longest to work out, and only the last page's are kept.
            accounts=[] if has_more else self._accounts(access_token, start, today),
            upserts=[
                item
                for day in _days(last + dt.timedelta(days=1), end)
                for item in self._day(access_token, day)
            ],
        )

    def remove(self, access_token: str) -> None:
        return None

    def _start(self, token: str, today: dt.date) -> dt.date:
        try:
            return dt.datetime.strptime(token.split("-")[2], "%Y%m%d").date()
        except (IndexError, ValueError):
            # Connected before ids held a date.
            return today - dt.timedelta(days=self.HISTORY_DAYS)

    def _accounts(self, token: str, start: dt.date, today: dt.date) -> list[BankAccount]:
        paid = dict.fromkeys(("checking", "savings"), Decimal(0))
        for day in _days(start + dt.timedelta(days=1), today):
            for item in self._day(token, day):
                account = item.account_id.removeprefix(f"{token}-")
                if account in paid:
                    paid[account] += item.amount
        checking = self.OPENING_CHECKING - paid["checking"]
        savings = self.OPENING_SAVINGS - paid["savings"]
        # Everything on the card since the last statement that was paid.
        owed = self._card_spending(token, self._last_paid_statement(today), today)
        limit = Decimal("5000.00")
        return [
            BankAccount(
                f"{token}-checking", "Everyday Checking", "4821", "depository", "checking",
                checking, checking, "USD",
            ),
            BankAccount(
                f"{token}-savings", "Rainy Day Savings", "9054", "depository", "savings",
                savings, savings, "USD",
            ),
            BankAccount(
                f"{token}-card", "Rewards Card", "7730", "credit", "credit card",
                owed, limit - owed, "USD",
            ),
        ]  # fmt: skip

    @staticmethod
    def _last_paid_statement(day: dt.date) -> dt.date:
        """The end of the last statement that was paid by the end of this day."""
        if day.day < _DEMO_CARD_PAID_ON:
            day = day.replace(day=1) - dt.timedelta(days=1)
        return day.replace(day=_DEMO_STATEMENT_ENDS_ON)

    def _card_spending(self, token: str, after: dt.date, until: dt.date) -> Decimal:
        return sum(
            (
                amount
                for day in _days(after + dt.timedelta(days=1), until)
                for _, _, amount, account in self._purchases(token, day)
                if account == "card"
            ),
            Decimal("0.00"),
        )

    def _purchases(self, token: str, day: dt.date) -> list[tuple[str, str, Decimal, str]]:
        """Name, category, amount and account, for everything bought on this day."""
        rng = random.Random(f"{token}{day}")  # noqa: S311 (sample data, not a secret)

        def price(low: int, high: int) -> Decimal:
            return Decimal(rng.randint(low * 100, high * 100)) / 100

        found = [
            (name, category, price(low, high), "card")
            for name, category, low, high, chance in _DEMO_PURCHASES
            if rng.random() < chance
        ]
        if day.day in _DEMO_MONTHLY:
            name, category, amount, account = _DEMO_MONTHLY[day.day]
            found.append((name, category, Decimal(amount), account))
        if day.day in _DEMO_SUBSCRIPTIONS:
            name, category, amount, rise, rises_in = _DEMO_SUBSCRIPTIONS[day.day]
            rises = day.year - 2024 - (day.month < rises_in)
            found.append((name, category, Decimal(amount) + Decimal(rise) * rises, "card"))
        if day.day == 20:
            # Heating in winter costs more than cooling in summer.
            low, high = (105, 145) if day.month in (12, 1, 2) else (68, 98)
            electric = price(low, high)
            found.append(("Cedar Valley Electric", "RENT_AND_UTILITIES", electric, "checking"))
        if season := _DEMO_SEASONS.get((day.month, day.day)):
            name, category, low, high = season
            found.append((name, category, price(low, high), "card"))
        return found

    def _day(self, token: str, day: dt.date) -> list[BankTransaction]:
        found = [(*item, None) for item in self._purchases(token, day)]
        if day.day in (15, 28):
            found.append(
                ("Lakeside Studio Payroll", "INCOME", Decimal("-1840.00"), "checking", None)
            )
        if day.day == 16:
            saved = Decimal("800.00")
            to, from_ = "TRANSFER_OUT_SAVINGS", "TRANSFER_IN_SAVINGS"
            found.append(("Transfer to savings", "TRANSFER_OUT", saved, "checking", to))
            found.append(("Transfer from checking", "TRANSFER_IN", -saved, "savings", from_))
        if day.day == _DEMO_CARD_PAID_ON:
            before = self._last_paid_statement(day - dt.timedelta(days=1))
            due = self._card_spending(token, before, self._last_paid_statement(day))
            detail = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"
            found.append(("Rewards Card payment", "LOAN_PAYMENTS", due, "checking", detail))
            found.append(("Payment received", "LOAN_PAYMENTS", -due, "card", detail))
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
                category_detail=detail,
                pending=False,
            )
            for n, (name, category, amount, account, detail) in enumerate(found)
        ]


def get_provider(name: str) -> BankProvider:
    if name == "demo":
        return DemoProvider()
    if not get_settings().plaid_client_id:
        raise BankError("PLAID_KEYS_MISSING")
    return PlaidProvider()
