"""Suggestions worth acting on. Each one carries the numbers it was worked out from, and the
website turns those into a sentence."""

import datetime as dt
from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal
from itertools import pairwise
from statistics import median

from app.forecast import CENT, FEWEST_MONTHS_AVERAGED, MONTHS_AVERAGED, Spending
from app.recurring import SCHEDULES

PRICE_RISE_DAYS = 120
LARGE_CHARGE_DAYS = 30
# Smaller differences are normal from month to month.
ABOVE_USUAL_SHARE = Decimal("1.25")
ABOVE_USUAL_AMOUNT = Decimal("40")
LARGE_CHARGE_TIMES = 3
LARGE_CHARGE_AMOUNT = Decimal("50")
LARGE_CHARGE_HISTORY = 5


@dataclass(frozen=True)
class Tip:
    # price_rise, over_budget, above_usual or large_charge
    kind: str
    category: str
    # The company, for tips about one.
    name: str | None
    date: dt.date | None
    # The new price, the predicted or current total, or the charge.
    amount: Decimal
    # What it is compared with: the old price, the budget, the usual total or usual charge.
    compared_with: Decimal
    # The extra cost: per year for a price rise, and once for everything else.
    difference: Decimal
    # How many charges or months the comparison is based on.
    based_on: int


def find_tips(spending: Spending, budgets: Mapping[str, Decimal]) -> list[Tip]:
    """Most money first within each kind, and the kinds that are easiest to act on first."""
    groups = [
        _price_rises(spending),
        _over_budget(spending, budgets),
        _above_usual(spending),
        _large_charges(spending),
    ]
    return [tip for tips in groups for tip in sorted(tips, key=lambda tip: -tip.difference)]


def _price_rises(spending: Spending) -> list[Tip]:
    tips = []
    since = spending.today - dt.timedelta(days=PRICE_RISE_DAYS)
    for bill in spending.bills(spending.today):
        if bill.varies:
            continue
        changes = [(a, b) for a, b in pairwise(bill.charges) if a.amount != b.amount]
        if not changes:
            continue
        before, after = changes[-1]
        if after.date < since or after.amount <= before.amount:
            continue
        per_year = next(each.times_per_year for each in SCHEDULES if each.every == bill.every)
        tips.append(
            Tip(
                kind="price_rise",
                category=bill.category,
                name=bill.name,
                date=after.date,
                amount=after.amount,
                compared_with=before.amount,
                difference=(after.amount - before.amount) * per_year,
                based_on=len(bill.charges),
            )
        )
    return tips


def _by_category(spending: Spending) -> dict[str, tuple[Decimal, Decimal, Decimal]]:
    """For each category: spent this month so far, the usual amount by this day of the month,
    and the usual amount after it."""
    months = spending.months[-MONTHS_AVERAGED:]
    this_month = spending.today.replace(day=1)
    day = spending.today.day
    found: dict[str, list[Decimal]] = defaultdict(lambda: [Decimal(0)] * 3)
    for charge in spending.charges:
        month = charge.date.replace(day=1)
        if month == this_month and charge.date.day <= day:
            found[charge.category][0] += charge.amount
        elif month in months:
            found[charge.category][1 if charge.date.day <= day else 2] += charge.amount
    return {
        name: (so_far, before / len(months), after / len(months))
        for name, (so_far, before, after) in found.items()
    }


def _over_budget(spending: Spending, budgets: Mapping[str, Decimal]) -> list[Tip]:
    if len(spending.months) < FEWEST_MONTHS_AVERAGED:
        return []
    tips = []
    for category, (so_far, _, usual_after) in _by_category(spending).items():
        limit = budgets.get(category)
        expected = (so_far + usual_after).quantize(CENT)
        # Once a budget is over, the budget itself already says so.
        if limit and so_far <= limit < expected:
            tips.append(
                Tip(
                    kind="over_budget",
                    category=category,
                    name=None,
                    date=None,
                    amount=expected,
                    compared_with=limit,
                    difference=expected - limit,
                    based_on=len(spending.months[-MONTHS_AVERAGED:]),
                )
            )
    return tips


def _above_usual(spending: Spending) -> list[Tip]:
    if len(spending.months) < FEWEST_MONTHS_AVERAGED:
        return []
    tips = []
    for category, (so_far, usual, _) in _by_category(spending).items():
        extra = so_far - usual
        if usual > 0 and so_far >= usual * ABOVE_USUAL_SHARE and extra >= ABOVE_USUAL_AMOUNT:
            tips.append(
                Tip(
                    kind="above_usual",
                    category=category,
                    name=None,
                    date=None,
                    amount=so_far,
                    compared_with=usual.quantize(CENT),
                    difference=extra.quantize(CENT),
                    based_on=len(spending.months[-MONTHS_AVERAGED:]),
                )
            )
    return tips


def _large_charges(spending: Spending) -> list[Tip]:
    since = spending.today - dt.timedelta(days=LARGE_CHARGE_DAYS)
    earlier: dict[str, list[Decimal]] = defaultdict(list)
    tips = []
    for charge in spending.charges:
        if charge.amount <= 0:
            continue
        before = earlier[charge.name]
        if charge.date > since and len(before) >= LARGE_CHARGE_HISTORY:
            usual = median(before)
            extra = charge.amount - usual
            if charge.amount >= usual * LARGE_CHARGE_TIMES and extra >= LARGE_CHARGE_AMOUNT:
                tips.append(
                    Tip(
                        kind="large_charge",
                        category=charge.category,
                        name=charge.name,
                        date=charge.date,
                        amount=charge.amount,
                        compared_with=usual.quantize(CENT),
                        difference=extra.quantize(CENT),
                        based_on=len(before),
                    )
                )
        before.append(charge.amount)
    return tips
