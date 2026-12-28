"""Work out what each account held on every past day.

Banks only report today's balance. Going back from it, each day's balance is the next day's
with that day's transactions undone.
"""

import datetime as dt
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal

ONE_DAY = dt.timedelta(days=1)

# Overdrafts and overpaid cards are real, but small. Past this, transactions must be missing
# (or the bank's test data doesn't add up), so a graph of the account would be made up.
LARGEST_WRONG_SIDE = Decimal("1000")


@dataclass(frozen=True)
class AccountHistory:
    # True when the balance is money owed, so spending raises it.
    owed: bool
    current: Decimal
    # Posted transactions added up by day. Positive is money out.
    out_by_day: Mapping[dt.date, Decimal] = field(default_factory=dict)


def daily_balances(
    account: AccountHistory, start: dt.date, today: dt.date
) -> dict[dt.date, Decimal]:
    """The balance at the end of each day from `start` to `today`."""
    sign = -1 if account.owed else 1
    # The bank can date a transaction a day ahead of the visitor. It is in the balance already.
    ahead = sum(amount for date, amount in account.out_by_day.items() if date > today)
    balances = {today: account.current}
    day = today
    while day > start:
        out = account.out_by_day.get(day, Decimal(0)) + (ahead if day == today else 0)
        balances[day - ONE_DAY] = balances[day] + sign * out
        day -= ONE_DAY
    return balances


def is_plausible(balances: Mapping[dt.date, Decimal]) -> bool:
    return min(balances.values()) >= -LARGEST_WRONG_SIDE
