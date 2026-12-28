"""Spot bills and subscriptions: charges from one company that arrive on a schedule."""

import calendar
import datetime as dt
import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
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
    # The most a price can change between two charges and still look like the same bill.
    # Weekly shopping also comes on a schedule, so short schedules need a steadier price.
    largest_change: Decimal
    # How late a charge can be before the subscription counts as stopped.
    grace_days: int
    times_per_year: int


SCHEDULES = [
    Schedule("week", 6, 8, 4, Decimal("1.25"), 4, 52),
    Schedule("two weeks", 12, 16, 4, Decimal("1.25"), 6, 26),
    Schedule("month", 25, 35, 3, Decimal("2"), 10, 12),
    Schedule("three months", 85, 97, 3, Decimal("2"), 20, 4),
]
# Any bill can change this much. A bigger change needs more evidence.
SMALL_CHANGE = Decimal("1.25")
# Regular income counts as pay when a month of it is at least this share of the largest payer's.
SMALLEST_PAY = Decimal("0.25")


@dataclass(frozen=True)
class Recurring:
    name: str
    category: str
    # What the next charge is likely to be.
    amount: Decimal
    # Set when a price that is usually steady changed with the latest charge.
    previous_amount: Decimal | None
    # True for bills such as electricity that differ each time.
    varies: bool
    every: str
    last_date: dt.date
    next_date: dt.date
    monthly_cost: Decimal
    # The charges this was worked out from, oldest first.
    charges: list[Charge] = field(default_factory=list, repr=False, compare=False)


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
        items = [_detect(group, today) for group in by_amount.values()]
        if None in items:
            # Some charges here aren't bills, so a schedule could be a coincidence.
            items = [_detect(group, today, extra_needed=1) for group in by_amount.values()]
        found += [item for item in items if item]
    return sorted(found, key=lambda item: (-item.monthly_cost, item.name))


def find_paydays(deposits: Iterable[Charge], today: dt.date) -> list[Recurring]:
    """Regular pay, given as charges with positive amounts. Small regular income next to it,
    such as interest, is left out."""
    companies: dict[str, list[Charge]] = defaultdict(list)
    for deposit in sorted(deposits, key=lambda item: item.date):
        companies[_company(deposit.name)].append(deposit)

    payers: list[list[Recurring]] = []
    for company in companies.values():
        if whole := _detect(company, today):
            payers.append([whole])
            continue
        # Pay on the 15th and the 30th has uneven gaps, but every second one is a month apart.
        halves = [_detect(company[start::2], today) for start in (0, 1)]
        if all(half and half.every == "month" for half in halves):
            payers.append(halves)

    monthly = [sum(item.monthly_cost for item in payer) for payer in payers]
    smallest = max(monthly, default=Decimal(0)) * SMALLEST_PAY
    return [
        item
        for payer, amount in zip(payers, monthly, strict=True)
        if amount >= smallest
        for item in payer
    ]


def upcoming(item: Recurring, after: dt.date, until: dt.date) -> list[dt.date]:
    """The dates a bill is expected on, later than `after` and up to `until`. One that is
    already late is expected the day after `after`."""
    schedule = next(each for each in SCHEDULES if each.every == item.every)
    usual_day = median_low(charge.date.day for charge in item.charges)
    dates = []
    count = 0
    while True:
        if schedule.times_per_year > 12:
            date = item.next_date + dt.timedelta(days=364 // schedule.times_per_year * count)
        else:
            months = 12 // schedule.times_per_year * count
            date = _add_months(item.next_date, months, usual_day) if count else item.next_date
        if count == 0:
            date = max(date, after + dt.timedelta(days=1))
        if date > until:
            return dates
        if date > after and date not in dates:
            dates.append(date)
        count += 1


def _company(name: str) -> str:
    """Drop reference numbers and punctuation, which can differ on every charge."""
    return " ".join(re.findall(r"[^\W\d_]+", name.casefold())) or name


def _detect(charges: list[Charge], today: dt.date, extra_needed: int = 0) -> Recurring | None:
    for schedule in SCHEDULES:
        run = _latest_run(charges, schedule)
        needed = schedule.charges_needed + extra_needed
        # Older charges that don't fit, or a price that swings, could mean a coincidence.
        if len(run) < len(charges) or _swings(run, schedule):
            needed += 1
        if len(run) >= needed:
            return _describe(run, schedule, today)
    return None


def _latest_run(charges: list[Charge], schedule: Schedule) -> list[Charge]:
    """The most recent charges that fit the schedule, going back until one doesn't."""
    start = len(charges) - 1
    while start > 0:
        earlier, later = charges[start - 1], charges[start]
        gap = (later.date - earlier.date).days
        if not schedule.shortest <= gap <= schedule.longest:
            break
        if _change(earlier, later) > schedule.largest_change:
            break
        start -= 1
    return charges[start:]


def _change(a: Charge, b: Charge) -> Decimal:
    return max(a.amount, b.amount) / min(a.amount, b.amount)


def _swings(run: list[Charge], schedule: Schedule) -> bool:
    """Whether the price made a big change that wasn't one new price after a steady one."""
    for index in range(1, len(run)):
        if _change(run[index - 1], run[index]) > SMALL_CHANGE:
            before = run[max(0, index - schedule.charges_needed) : index]
            steady = len({charge.amount for charge in before}) == 1
            if len(before) < schedule.charges_needed or not steady:
                return True
    return False


def _describe(run: list[Charge], schedule: Schedule, today: dt.date) -> Recurring | None:
    previous, last = run[-2:]
    next_date = _next_date(run, schedule)
    if today > next_date + dt.timedelta(days=schedule.grace_days):
        return None
    changes = sum(a.amount != b.amount for a, b in pairwise(run))
    varies = changes > (len(run) - 1) / 2
    # A bill that differs each time is likely to be near its recent average next time.
    recent = [charge.amount for charge in run[-6:]]
    amount = (sum(recent) / len(recent)).quantize(Decimal("0.01")) if varies else last.amount
    price_changed = not varies and last.amount != previous.amount
    return Recurring(
        name=last.name,
        category=last.category,
        amount=amount,
        previous_amount=previous.amount if price_changed else None,
        varies=varies,
        every=schedule.every,
        last_date=last.date,
        next_date=next_date,
        monthly_cost=(amount * schedule.times_per_year / 12).quantize(Decimal("0.01")),
        charges=run,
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
