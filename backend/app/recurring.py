"""Spot bills and subscriptions: charges from one company that arrive on a schedule."""

import calendar
import datetime as dt
import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal
from itertools import pairwise
from statistics import median_low


@dataclass(frozen=True)
class Charge:
    date: dt.date
    name: str
    category: str
    amount: Decimal


@dataclass(frozen=True)
class Schedule:
    every: str
    # The fewest and most days allowed between two charges. Weekends and short months
    # move real bills by a few days.
    shortest: int
    longest: int
    # Short gaps happen by chance more easily, so they need more charges as evidence.
    charges_needed: int
    # How late a charge can be before the subscription counts as stopped.
    grace_days: int
    times_per_year: int


SCHEDULES = [
    Schedule("week", 6, 8, 4, 4, 52),
    Schedule("two weeks", 12, 16, 4, 6, 26),
    Schedule("month", 25, 35, 3, 10, 12),
    Schedule("three months", 85, 97, 3, 20, 4),
]
# A bill can change a little each time. A bigger jump suggests separate purchases.
LARGEST_CHANGE = Decimal("1.25")


@dataclass(frozen=True)
class Recurring:
    name: str
    category: str
    amount: Decimal
    # Set when the price had been steady and the latest charge changed it.
    previous_amount: Decimal | None
    # True for bills such as electricity that differ each time.
    varies: bool
    every: str
    last_date: dt.date
    next_date: dt.date
    monthly_cost: Decimal


def find_recurring(charges: Iterable[Charge], today: dt.date) -> list[Recurring]:
    """Return the schedules that are still active, most expensive first."""
    companies: dict[str, list[Charge]] = defaultdict(list)
    for charge in sorted(charges, key=lambda item: item.date):
        companies[_company(charge.name)].append(charge)

    found = []
    for company in companies.values():
        if whole := _detect(company, today):
            found.append(whole)
            continue
        # One company can bill for several things, so look at each price by itself.
        by_amount: dict[Decimal, list[Charge]] = defaultdict(list)
        for charge in company:
            by_amount[charge.amount].append(charge)
        found += [item for group in by_amount.values() if (item := _detect(group, today))]
    return sorted(found, key=lambda item: (-item.monthly_cost, item.name))


def _company(name: str) -> str:
    """Drop reference numbers and punctuation, which can differ on every charge."""
    return " ".join(re.findall(r"[^\W\d_]+", name.casefold())) or name


def _detect(charges: list[Charge], today: dt.date) -> Recurring | None:
    gaps = [(later.date - earlier.date).days for earlier, later in pairwise(charges)]
    schedule = next(
        (
            option
            for option in SCHEDULES
            if len(charges) >= option.charges_needed
            and all(option.shortest <= gap <= option.longest for gap in gaps)
        ),
        None,
    )
    if schedule is None:
        return None
    if any(
        max(a.amount, b.amount) > min(a.amount, b.amount) * LARGEST_CHANGE
        for a, b in pairwise(charges)
    ):
        return None

    last = charges[-1]
    next_date = _next_date(charges, schedule)
    if today > next_date + dt.timedelta(days=schedule.grace_days):
        return None
    earlier = {charge.amount for charge in charges[:-1]}
    price_changed = len(earlier) == 1 and last.amount not in earlier
    return Recurring(
        name=last.name,
        category=last.category,
        amount=last.amount,
        previous_amount=charges[-2].amount if price_changed else None,
        varies=len(earlier) > 1,
        every=schedule.every,
        last_date=last.date,
        next_date=next_date,
        monthly_cost=(last.amount * schedule.times_per_year / 12).quantize(Decimal("0.01")),
    )


def _next_date(charges: list[Charge], schedule: Schedule) -> dt.date:
    last = charges[-1].date
    if schedule.times_per_year > 12:
        return last + dt.timedelta(days=364 // schedule.times_per_year)
    months = 12 // schedule.times_per_year
    # The usual day of the month, so one charge moved by a weekend doesn't move the rest.
    usual_day = median_low(charge.date.day for charge in charges)
    expected = _add_months(last, months, usual_day)
    if schedule.shortest <= (expected - last).days <= schedule.longest:
        return expected
    return _add_months(last, months, last.day)


def _add_months(date: dt.date, months: int, day: int) -> dt.date:
    years, month = divmod(date.month - 1 + months, 12)
    year = date.year + years
    return dt.date(year, month + 1, min(day, calendar.monthrange(year, month + 1)[1]))
