"""Predict spending and the balance from past months, and measure how wrong that would have
been.

The method is simple on purpose, so it can be explained in one sentence: known bills on the
dates they are due, plus the average of everything else over the last six full months. Every
range comes from repeating the same prediction at earlier dates, using only what was known
then, and seeing how far off it was.
"""

import calendar
import datetime as dt
import math
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal

from app.recurring import (
    Charge,
    Recurring,
    find_paydays,
    find_recurring,
    upcoming,
)

ZERO = Decimal("0.00")
CENT = Decimal("0.01")

MONTHS_AVERAGED = 6
FEWEST_MONTHS_AVERAGED = 3
MONTHS_AHEAD = 3
# With fewer, the prediction for the third month could not be tested even once.
MONTHS_NEEDED = FEWEST_MONTHS_AVERAGED + MONTHS_AHEAD + 1
MOST_TESTS = 12
# Ranges are wide enough to have covered this share of past predictions.
COVERAGE = 0.8

BALANCE_DAYS = 30
BALANCE_LOOKBACK_DAYS = 182
BALANCE_FEWEST_DAYS = 90


@dataclass(frozen=True)
class Range:
    amount: Decimal
    low: Decimal
    high: Decimal


@dataclass(frozen=True)
class MonthPrediction:
    month: dt.date
    range: Range
    # The part that comes from known bills.
    bills: Decimal
    # How many past predictions the range comes from.
    tested: int


@dataclass(frozen=True)
class PastPrediction:
    """What would have been predicted for a month, and what really happened."""

    month: dt.date
    predicted: Decimal
    actual: Decimal


def add_months(month: dt.date, count: int) -> dt.date:
    years, index = divmod(month.year * 12 + month.month - 1 + count, 12)
    return dt.date(years, index + 1, 1)


def end_of_month(date: dt.date) -> dt.date:
    return date.replace(day=calendar.monthrange(date.year, date.month)[1])


def full_months(start: dt.date, today: dt.date) -> list[dt.date]:
    """Finished months that the history covers from their first day."""
    month = start if start.day == 1 else add_months(start.replace(day=1), 1)
    months = []
    while month < today.replace(day=1):
        months.append(month)
        month = add_months(month, 1)
    return months


def _months_ago(date: dt.date, count: int) -> dt.date:
    month = add_months(date.replace(day=1), -count)
    return min(month.replace(day=1) + dt.timedelta(days=date.day - 1), end_of_month(month))


def _margin(errors: Sequence[Decimal]) -> Decimal:
    ordered = sorted(abs(error) for error in errors)
    return ordered[math.ceil(COVERAGE * len(ordered)) - 1]


def _range(amount: Decimal, margin: Decimal, floor: Decimal | None = None) -> Range:
    low = amount - margin
    return Range(
        amount=amount.quantize(CENT),
        low=(low if floor is None else max(low, floor)).quantize(CENT),
        high=(amount + margin).quantize(CENT),
    )


class Spending:
    """Predictions about spending. `charges` holds refunds too, as negative amounts."""

    def __init__(self, charges: Sequence[Charge], start: dt.date, today: dt.date) -> None:
        self.charges = sorted(charges, key=lambda item: item.date)
        self.start = start
        self.today = today
        self.months = full_months(start, today)
        self._bills: dict[dt.date, list[Recurring]] = {}

    def bills(self, as_of: dt.date) -> list[Recurring]:
        """The bills that could have been known on that date."""
        if as_of not in self._bills:
            known = [item for item in self.charges if item.date <= as_of and item.amount > 0]
            self._bills[as_of] = find_recurring(known, as_of)
        return self._bills[as_of]

    def total(self, month: dt.date, after_day: int = 0) -> Decimal:
        return sum(
            (
                item.amount
                for item in self.charges
                if item.date.replace(day=1) == month and item.date.day > after_day
            ),
            ZERO,
        )

    def _everyday(self, as_of: dt.date, after_day: int = 0) -> Decimal:
        """The usual spending in a month that isn't a known bill, after a day of the month."""
        months = full_months(self.start, as_of)[-MONTHS_AVERAGED:]
        billed = [charge for bill in self.bills(as_of) for charge in bill.charges]
        known_bills = sum(
            (
                charge.amount
                for charge in billed
                if charge.date.replace(day=1) in months and charge.date.day > after_day
            ),
            ZERO,
        )
        return (sum(self.total(month, after_day) for month in months) - known_bills) / len(months)

    def _due(self, as_of: dt.date, after: dt.date, until: dt.date) -> Decimal:
        return sum(
            (
                bill.amount * sum(date > after for date in upcoming(bill, as_of, until))
                for bill in self.bills(as_of)
            ),
            ZERO,
        )

    def _month_ahead(self, as_of: dt.date, ahead: int) -> tuple[Decimal, Decimal]:
        """The predicted total for a later month, and the bills in it."""
        month = add_months(as_of.replace(day=1), ahead)
        bills = self._due(as_of, month - dt.timedelta(days=1), end_of_month(month))
        return max(bills + self._everyday(as_of), ZERO), bills

    def _rest_of_month(self, as_of: dt.date) -> Decimal:
        due = self._due(as_of, as_of, end_of_month(as_of))
        return due + self._everyday(as_of, as_of.day)

    def _test_dates(self, ahead: int) -> list[dt.date]:
        """Earlier dates to predict from, newest first, whose answer is known by now."""
        fewest_back = ahead + 1
        most_back = min(len(self.months) - FEWEST_MONTHS_AVERAGED, fewest_back + MOST_TESTS - 1)
        return [_months_ago(self.today, back) for back in range(fewest_back, most_back + 1)]

    def past_predictions(self, ahead: int = 1) -> list[PastPrediction]:
        """Oldest first."""
        found = []
        for as_of in reversed(self._test_dates(ahead)):
            month = add_months(as_of.replace(day=1), ahead)
            predicted = self._month_ahead(as_of, ahead)[0].quantize(CENT)
            found.append(PastPrediction(month, predicted, self.total(month)))
        return found

    def next_months(self) -> list[MonthPrediction]:
        predictions = []
        margin = ZERO
        for ahead in range(1, MONTHS_AHEAD + 1):
            amount, bills = self._month_ahead(self.today, ahead)
            errors = [past.actual - past.predicted for past in self.past_predictions(ahead)]
            # Looking further ahead is never more certain, whatever a few lucky tests say.
            margin = max(margin, _margin(errors))
            month = add_months(self.today.replace(day=1), ahead)
            predictions.append(
                MonthPrediction(
                    month, _range(amount, margin, ZERO), bills.quantize(CENT), len(errors)
                )
            )
        return predictions

    def past_month_ends(self) -> list[PastPrediction]:
        found = []
        for as_of in reversed(self._test_dates(0)):
            month = as_of.replace(day=1)
            actual = self.total(month)
            so_far = actual - self.total(month, as_of.day)
            predicted = (so_far + self._rest_of_month(as_of)).quantize(CENT)
            found.append(PastPrediction(month, predicted, actual))
        return found

    def so_far(self) -> Decimal:
        month = self.today.replace(day=1)
        return self.total(month) - self.total(month, self.today.day)

    def month_end(self) -> Range:
        so_far = self.so_far()
        errors = [past.actual - past.predicted for past in self.past_month_ends()]
        return _range(so_far + self._rest_of_month(self.today), _margin(errors), so_far)


@dataclass(frozen=True)
class Flow:
    """One transaction in the accounts whose balance is predicted."""

    date: dt.date
    name: str
    # Positive is money out.
    amount: Decimal
    # income, spending or not_counted. See app.categories.
    kind: str


@dataclass(frozen=True)
class BalancePrediction:
    date: dt.date
    range: Range


class Balance:
    """Predicts the balance day by day. Pay and bills land on their dates, and everything
    else is spread evenly."""

    def __init__(
        self, flows: Sequence[Flow], current: Decimal, start: dt.date, today: dt.date
    ) -> None:
        self.flows = flows
        self.current = current
        self.start = start
        self.today = today

    def _change(self, as_of: dt.date) -> list[Decimal]:
        """The predicted change after 1, 2, 3… days."""
        since = max(self.start, as_of - dt.timedelta(days=BALANCE_LOOKBACK_DAYS))
        known = [flow for flow in self.flows if flow.date <= as_of]
        bills = find_recurring(
            (
                Charge(flow.date, flow.name, "", flow.amount)
                for flow in known
                if flow.kind == "spending" and flow.amount > 0
            ),
            as_of,
        )
        pay = find_paydays(
            (
                Charge(flow.date, flow.name, "", -flow.amount)
                for flow in known
                if flow.kind == "income" and flow.amount < 0
            ),
            as_of,
        )
        scheduled = [(item, 1) for item in pay] + [(item, -1) for item in bills]

        overall = -sum((flow.amount for flow in known if flow.date > since), ZERO)
        explained = sum(
            (
                sign * charge.amount
                for item, sign in scheduled
                for charge in item.charges
                if charge.date > since
            ),
            ZERO,
        )
        per_day = (overall - explained) / (as_of - since).days

        until = as_of + dt.timedelta(days=BALANCE_DAYS)
        on_day = [ZERO] * (BALANCE_DAYS + 1)
        for item, sign in scheduled:
            for date in upcoming(item, as_of, until):
                on_day[(date - as_of).days] += sign * item.amount
        changes = []
        total = ZERO
        for amount in on_day[1:]:
            total += amount + per_day
            changes.append(total)
        return changes

    def _errors(self) -> list[list[Decimal]]:
        """For each past test, how far off the prediction was after 1, 2, 3… days."""
        tests = []
        for back in range(1, MOST_TESTS + 1):
            as_of = _months_ago(self.today, back)
            if (as_of - self.start).days < BALANCE_FEWEST_DAYS:
                break
            if as_of + dt.timedelta(days=BALANCE_DAYS) > self.today:
                continue
            actual = [ZERO] * (BALANCE_DAYS + 1)
            for flow in self.flows:
                if 0 < (days := (flow.date - as_of).days) <= BALANCE_DAYS:
                    actual[days] -= flow.amount
            errors = []
            total = ZERO
            for amount, predicted in zip(actual[1:], self._change(as_of), strict=True):
                total += amount
                errors.append(total - predicted)
            tests.append(errors)
        return tests

    def typical_error(self) -> Decimal | None:
        """The average miss at the end of the prediction."""
        if not (tests := self._errors()):
            return None
        return (sum(abs(errors[-1]) for errors in tests) / len(tests)).quantize(CENT)

    def next_days(self) -> list[BalancePrediction]:
        if not (tests := self._errors()):
            return []
        predictions = []
        margin = ZERO
        for index, change in enumerate(self._change(self.today)):
            margin = max(margin, _margin([errors[index] for errors in tests]))
            date = self.today + dt.timedelta(days=index + 1)
            predictions.append(BalancePrediction(date, _range(self.current + change, margin)))
        return predictions
