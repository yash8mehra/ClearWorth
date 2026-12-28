"""How far along a saving goal is.

This only does the arithmetic, so anything that knows a target and an amount can use it.
"""

import datetime as dt
from dataclasses import dataclass
from decimal import ROUND_UP, Decimal

CENT = Decimal("0.01")
ZERO = Decimal("0.00")


@dataclass(frozen=True)
class Progress:
    saved: Decimal
    # What is still missing. Zero once the goal is reached.
    left: Decimal
    reached: bool
    # What to put aside each month to get there in time. Null without a date, once the date
    # has passed, and once the goal is reached.
    monthly_needed: Decimal | None


def months_until(date: dt.date, today: dt.date) -> int:
    """Months until a later date. A started month counts as a whole one."""
    months = (date.year - today.year) * 12 + date.month - today.month
    return max(1, months + (date.day > today.day))


def progress(target: Decimal, saved: Decimal, date: dt.date | None, today: dt.date) -> Progress:
    # An overdrawn account has nothing saved in it, rather than less than nothing.
    saved = max(saved, ZERO)
    left = max(target - saved, ZERO)
    monthly = None
    if left and date and date > today:
        # Rounded up, because rounding down would end a few cents short.
        monthly = (left / months_until(date, today)).quantize(CENT, ROUND_UP)
    return Progress(saved=saved, left=left, reached=not left, monthly_needed=monthly)
