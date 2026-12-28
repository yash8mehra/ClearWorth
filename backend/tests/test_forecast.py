import datetime as dt
from decimal import Decimal

import pytest
from sqlalchemy import select, update

from app.db import system_session
from app.forecast import (
    BALANCE_DAYS,
    MONTHS_NEEDED,
    Balance,
    Flow,
    Spending,
    add_months,
    full_months,
)
from app.models import Account
from app.recurring import Charge, find_paydays, find_recurring, upcoming

EMAIL = "ana@example.com"
START = dt.date(2025, 1, 1)
TODAY = dt.date(2026, 3, 20)


def monthly(name: str, day: int, amounts, start=START) -> list[Charge]:
    return [
        Charge(add_months(start, n).replace(day=day), name, "OTHER", Decimal(amount))
        for n, amount in enumerate(amounts)
    ]


def test_a_month_counts_only_when_the_history_covers_all_of_it():
    months = full_months(dt.date(2025, 12, 2), TODAY)
    assert months == [dt.date(2026, 1, 1), dt.date(2026, 2, 1)]
    assert full_months(dt.date(2026, 2, 1), TODAY) == [dt.date(2026, 2, 1)]


def test_steady_spending_is_predicted_exactly():
    charges = monthly("Rent", 1, [900] * 15) + monthly("Market", 25, [100] * 14)
    spending = Spending(charges, START, TODAY)
    for month in spending.next_months():
        assert (month.range.low, month.range.amount, month.range.high) == (1000, 1000, 1000)
        assert month.bills == 1000
    assert spending.month_end().amount == 1000


def test_a_new_price_is_used_from_the_next_bill_on():
    charges = monthly("Rent", 1, [900] * 14 + [950])
    assert Spending(charges, START, TODAY).next_months()[0].range.amount == 950


def test_the_range_covers_most_past_misses():
    # Spending jumps between two amounts, so the average is always off by about 50.
    amounts = [100, 200] * 7
    charges = [
        Charge(add_months(START, n).replace(day=3 + n), f"Shop {n}", "OTHER", Decimal(amount))
        for n, amount in enumerate(amounts)
    ]
    spending = Spending(charges, START, TODAY)
    first = spending.next_months()[0].range
    misses = [abs(p.actual - p.predicted) for p in spending.past_predictions()]
    covered = [miss <= first.amount - first.low for miss in misses]
    assert sum(covered) >= 0.8 * len(covered)
    assert first.low < first.amount < first.high


def test_ranges_never_narrow_further_ahead():
    charges = [
        Charge(START + dt.timedelta(days=n), f"Shop {n}", "OTHER", Decimal(n * 37 % 90))
        for n in range((TODAY - START).days)
    ]
    widths = [m.range.high - m.range.amount for m in Spending(charges, START, TODAY).next_months()]
    assert widths == sorted(widths)


def test_past_predictions_use_only_what_was_known_then():
    charges = monthly("Rent", 1, [900] * 15)
    spending = Spending(charges, START, TODAY)
    before = spending.past_predictions()[0]
    # Something huge later on must not change what would have been predicted earlier.
    later = Charge(dt.date(2026, 2, 10), "Car", "OTHER", Decimal("9000"))
    after = Spending([*charges, later], START, TODAY).past_predictions()[0]
    assert after == before


def test_month_end_never_drops_below_what_is_already_spent():
    charges = monthly("Shop", 5, [50] * 14 + [700])
    month_end = Spending(charges, START, TODAY).month_end()
    assert month_end.low >= 700


def test_pay_twice_a_month_is_found():
    deposits = monthly("Payroll", 15, [1840] * 14) + monthly("Payroll", 28, [1840] * 14)
    found = find_paydays(deposits, TODAY)
    assert sorted(item.next_date.day for item in found) == [15, 28]


def test_upcoming_dates_include_a_late_bill_once():
    bill = find_recurring(monthly("Rent", 18, [900] * 14), TODAY)[0]
    assert bill.next_date == dt.date(2026, 3, 18)
    dates = upcoming(bill, TODAY, dt.date(2026, 5, 31))
    assert dates == [dt.date(2026, 3, 21), dt.date(2026, 4, 18), dt.date(2026, 5, 18)]


def test_balance_moves_on_paydays_and_bill_dates():
    flows = [
        Flow(item.date, item.name, item.amount, "spending")
        for item in monthly("Rent", 1, [900] * 15)
    ] + [
        Flow(item.date, item.name, -item.amount, "income")
        for item in monthly("Payroll", 28, [2000] * 14)
    ]
    days = Balance(flows, Decimal("500"), START, TODAY).next_days()
    assert len(days) == BALANCE_DAYS
    on = {day.date: day.range.amount for day in days}
    assert on[dt.date(2026, 3, 27)] == 500
    assert on[dt.date(2026, 3, 28)] == 2500
    assert on[dt.date(2026, 4, 1)] == 1600
    assert days[-1].range.low == days[-1].range.high


@pytest.fixture
def today(monkeypatch):
    monkeypatch.setattr("app.routes.reports.server_today", lambda: TODAY)


def test_too_little_history_gives_no_numbers(signed_up, today, add_transactions):
    ana = signed_up(EMAIL)
    empty = ana.get("/api/reports/forecast").json()
    assert (empty["full_months"], empty["months"], empty["history_start"]) == (0, [], None)

    add_transactions(EMAIL, ("2025-12-10", "Market", "5.00", "FOOD_AND_DRINK"))
    body = ana.get("/api/reports/forecast").json()
    assert (body["full_months"], body["months_needed"]) == (2, MONTHS_NEEDED)
    assert (body["month_end"], body["months"], body["balance"]) == (None, [], [])


def test_sample_bank_gets_every_forecast(signed_up, connect_bank):
    ana = signed_up(EMAIL)
    connect_bank(ana)
    body = ana.get("/api/reports/forecast").json()
    assert len(body["months"]) == 3
    assert len(body["balance"]) == BALANCE_DAYS
    assert len(body["past_months"]) == 12
    for item in [body["month_end"], *(month["range"] for month in body["months"])]:
        assert Decimal(item["low"]) <= Decimal(item["amount"]) <= Decimal(item["high"])
    summary = ana.get("/api/reports/summary").json()
    actual = {month["month"]: month["spending"] for month in summary["months"]}
    for past in body["past_months"]:
        if past["month"] in actual:
            assert past["actual"] == actual[past["month"]]


def test_upcoming_bills_and_whats_left_until_payday(signed_up, today, add_transactions):
    ana = signed_up(EMAIL)
    add_transactions(
        EMAIL,
        *[(f"2026-0{n}-01", "Rent", "900.00", "RENT_AND_UTILITIES") for n in (1, 2, 3)],
        *[(f"2026-0{n}-10", "Streamly", "15.99", "ENTERTAINMENT") for n in (1, 2, 3)],
        *[(f"2026-0{n}-05", "Payroll", "-2000.00", "INCOME") for n in (1, 2, 3)],
    )
    with system_session() as db:
        db.execute(update(Account).values(current_balance=1200, currency="USD", subtype="checking"))
    body = ana.get("/api/reports/upcoming").json()
    assert [(b["date"], b["name"]) for b in body["bills"]] == [
        ("2026-04-01", "Rent"),
        ("2026-04-10", "Streamly"),
    ]
    assert body["payday"] == {"date": "2026-04-05", "name": "Payroll", "amount": "2000.00"}
    assert (body["checking"], body["left_until_payday"]) == ("1200.00", "300.00")


def card_account(owed: str) -> None:
    """Turn the newest connection's account into a credit card."""
    with system_session() as db:
        account = db.scalars(select(Account).where(Account.subtype.is_(None))).one()
        account.bank_name, account.type, account.subtype = "Rewards Card", "credit", "credit card"
        account.current_balance, account.currency = Decimal(owed), "USD"


def checking_account(balance: str) -> None:
    with system_session() as db:
        db.execute(
            update(Account).values(current_balance=balance, currency="USD", subtype="checking")
        )


PAYMENT = {"category_detail": "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"}


def test_a_card_payment_due_before_payday_is_taken_off(signed_up, today, add_transactions):
    ana = signed_up(EMAIL)
    # The payments swing far more than a bill would.
    paid = [("01-25", "300.00"), ("02-25", "1400.00")]
    paid = [("2025-12-25", "900.00"), *((f"2026-{day}", amount) for day, amount in paid)]
    add_transactions(
        EMAIL,
        *[(f"2026-0{n}-05", "Payroll", "-2000.00", "INCOME") for n in (1, 2, 3)],
        *[(day, "Card payment", amount, "LOAN_PAYMENTS", PAYMENT) for day, amount in paid],
    )
    checking_account("1200.00")
    # Another card that is never paid from here must not be guessed at.
    for name, owed in (("Rewards", "250.00"), ("Other", "70.00")):
        rows = [(day, "Payment", f"-{amount}", "LOAN_PAYMENTS", PAYMENT) for day, amount in paid]
        add_transactions(
            EMAIL,
            *(rows if name == "Rewards" else [(TODAY.isoformat(), "Shoes", "70.00", "TRAVEL")]),
        )
        card_account(owed)
    body = ana.get("/api/reports/upcoming").json()
    assert body["card_payments"] == [
        {"date": "2026-03-25", "name": "Rewards Card", "amount": "250.00"}
    ]
    assert (body["bills_before_payday"], body["left_until_payday"]) == ("0.00", "950.00")
    assert body["owed_on_cards"] == "320.00"


def test_without_a_regular_card_payment_only_the_debt_is_reported(
    signed_up, today, add_transactions
):
    ana = signed_up(EMAIL)
    add_transactions(EMAIL, ("2026-03-05", "Payroll", "-2000.00", "INCOME"))
    checking_account("1200.00")
    add_transactions(EMAIL, ("2026-03-06", "Shoes", "70.00", "TRAVEL"))
    card_account("70.00")
    body = ana.get("/api/reports/upcoming").json()
    assert body["card_payments"] == []
    assert (body["left_until_payday"], body["owed_on_cards"]) == ("1200.00", "70.00")


@pytest.mark.parametrize("date", ["2026-03-17", "2026-06-22"])
def test_the_card_payment_counts_until_it_is_made(signed_up, connect_bank, monkeypatch, date):
    day = dt.date.fromisoformat(date)
    monkeypatch.setattr("tests.sample_bank.sample_today", lambda: day)
    monkeypatch.setattr("app.routes.reports.server_today", lambda: day)
    ana = signed_up(EMAIL)
    connect_bank(ana)
    body = ana.get("/api/reports/upcoming").json()
    [payment] = body["card_payments"]
    assert payment["name"] == "Rewards Card"
    assert payment["amount"] == body["owed_on_cards"]


def test_monthly_interest_is_not_a_payday():
    pay = monthly("Payroll", 28, [2000] * 14)
    interest = monthly("Interest", 24, [Decimal("4.22")] * 14)
    second_job = monthly("Bakery", 10, [700] * 14)
    found = find_paydays(pay + interest + second_job, TODAY)
    assert {item.name for item in found} == {"Payroll", "Bakery"}


def test_reports_need_a_login_and_stay_private(signed_up, connect_bank):
    ana, bo = signed_up(EMAIL), signed_up("bo@example.com")
    connect_bank(bo)
    assert ana.get("/api/reports/balances").json()["points"] == []
    assert ana.get("/api/reports/upcoming").json()["bills"] == []
    assert ana.get("/api/reports/tips").json()["tips"] == []
    ana.cookies.clear()
    for path in ("balances", "forecast", "upcoming", "tips"):
        assert ana.get(f"/api/reports/{path}").status_code == 401
