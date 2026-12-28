"""A stand-in for Plaid with made-up transactions, so tests need no keys and no network.

It isn't part of the app: the Docker image leaves this folder out. The backend tests put it in
Plaid's place in conftest.py. For the browser tests, frontend/e2e/docker-compose.yml mounts this
folder and starts the app's programs through this file:

    python -m tests.sample_bank uvicorn app.main:app
"""

import datetime as dt
import random
import runpy
import shutil
import sys
import uuid
from decimal import Decimal

import app.bank
from app.bank import BankAccount, BankTransaction, SyncPage

_PURCHASES = [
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
_MONTHLY = {
    # day of the month: name, category, amount, account
    1: ("Maple Street Apartments", "RENT_AND_UTILITIES", "1250.00", "checking"),
    12: ("Brightline Internet", "RENT_AND_UTILITIES", "59.00", "checking"),
}
_SUBSCRIPTIONS = {
    # day of the month: name, category, price in 2024, yearly rise, month it rises in
    5: ("Streamly", "ENTERTAINMENT", "11.99", "2.00", 11),
    9: ("Boxwood Cloud Storage", "GENERAL_SERVICES", "3.99", "1.00", 7),
    18: ("Peak Fitness", "PERSONAL_CARE", "30.00", "2.00", 3),
}
# One more purchase in the busier months, with the lowest and highest amount.
_SEASONS = {
    (7, 6): ("Skylark Airlines", "TRAVEL", 240, 420),
    (7, 19): ("Harbor Inn", "TRAVEL", 180, 330),
    (10, 21): ("Alder Dental", "MEDICAL", 90, 160),
    (12, 9): ("Wren & Co Gifts", "GENERAL_MERCHANDISE", 60, 140),
    (12, 17): ("Wren & Co Gifts", "GENERAL_MERCHANDISE", 60, 140),
}
_CARD_PAID_ON = 25
_STATEMENT_ENDS_ON = 21


def sample_today() -> dt.date:
    """The earliest date anywhere, so no visitor sees transactions from their tomorrow."""
    return (dt.datetime.now(dt.UTC) - dt.timedelta(hours=12)).date()


def _days(first: dt.date, last: dt.date) -> list[dt.date]:
    return [first + dt.timedelta(days=n) for n in range((last - first).days + 1)]


class SampleBank:
    """Invents two years of history, then a few new transactions for each new day.

    The cursor is the last date returned, and a day's transactions depend only on the
    connection and the date, so repeated syncs agree with each other. The balances are added
    up from the same transactions. The connection's id holds the date it starts from.
    """

    HISTORY_DAYS = 730
    DAYS_PER_PAGE = 60
    OPENING_CHECKING = Decimal("2650.00")
    OPENING_SAVINGS = Decimal("4200.00")

    def create_link_token(self, user_id: uuid.UUID, access_token: str | None = None) -> str:
        return "sample"

    def exchange_public_token(self, public_token: str) -> tuple[str, str]:
        start = sample_today() - dt.timedelta(days=self.HISTORY_DAYS)
        item_id = f"sample-{start:%Y%m%d}-{uuid.uuid4()}"
        return f"access-{item_id}", item_id

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage:
        today = sample_today()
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
            # A test can pick a token of its own, without a date.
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
        if day.day < _CARD_PAID_ON:
            day = day.replace(day=1) - dt.timedelta(days=1)
        return day.replace(day=_STATEMENT_ENDS_ON)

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
            for name, category, low, high, chance in _PURCHASES
            if rng.random() < chance
        ]
        if day.day in _MONTHLY:
            name, category, amount, account = _MONTHLY[day.day]
            found.append((name, category, Decimal(amount), account))
        if day.day in _SUBSCRIPTIONS:
            name, category, amount, rise, rises_in = _SUBSCRIPTIONS[day.day]
            rises = day.year - 2024 - (day.month < rises_in)
            found.append((name, category, Decimal(amount) + Decimal(rise) * rises, "card"))
        if day.day == 20:
            # Heating in winter costs more than cooling in summer.
            low, high = (105, 145) if day.month in (12, 1, 2) else (68, 98)
            electric = price(low, high)
            found.append(("Cedar Valley Electric", "RENT_AND_UTILITIES", electric, "checking"))
        if season := _SEASONS.get((day.month, day.day)):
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
        if day.day == _CARD_PAID_ON:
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


if __name__ == "__main__":
    app.bank.PlaidProvider = SampleBank
    del sys.argv[0]
    runpy.run_path(shutil.which(sys.argv[0]), run_name="__main__")
