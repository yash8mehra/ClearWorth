import datetime as dt
from decimal import Decimal

import pytest
from sqlalchemy import select, update

from app.categories import NOT_COUNTED
from app.db import system_session
from app.models import Account, Transaction

EMAIL = "ana@example.com"


@pytest.fixture
def ana(signed_up):
    return signed_up(EMAIL)


@pytest.fixture
def today(monkeypatch):
    """Pretend the server's date is 2026-03-20."""
    date = dt.date(2026, 3, 20)
    monkeypatch.setattr("app.routes.reports.server_today", lambda: date)
    return date


def month(body: dict, name: str) -> dict:
    return next(item for item in body["months"] if item["month"] == name)


def test_empty_account_has_no_months(ana):
    body = ana.get("/api/reports/summary").json()
    assert body["months"] == []
    assert body["history_start"] is None


def test_adds_up_income_and_spending_by_month(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2026-01-31", "Market", "10.10", "FOOD_AND_DRINK"),
        ("2026-03-01", "Market", "20.20", "FOOD_AND_DRINK"),
        ("2026-03-02", "Cafe", "0.10", "FOOD_AND_DRINK"),
        ("2026-03-03", "Rent", "900.00", "RENT_AND_UTILITIES"),
        ("2026-03-15", "Payroll", "-1840.00", "INCOME"),
    )
    body = ana.get("/api/reports/summary").json()
    # February had no transactions, but it still takes its place in the trend.
    assert [item["month"] for item in body["months"]] == ["2026-01-01", "2026-02-01", "2026-03-01"]
    assert month(body, "2026-02-01")["spending"] == "0.00"
    march = month(body, "2026-03-01")
    (part,) = march.pop("accounts")
    assert (part["income"], part["spending"]) == ("1840.00", "920.30")
    assert march == {
        "month": "2026-03-01",
        "income": "1840.00",
        "spending": "920.30",
        "categories": [
            {"category": "RENT_AND_UTILITIES", "amount": "900.00"},
            {"category": "FOOD_AND_DRINK", "amount": "20.30"},
        ],
        "not_counted_in": "0.00",
        "not_counted_out": "0.00",
        "to_savings": None,
    }
    assert body["history_start"] == "2026-01-31"


def test_refund_lowers_spending_instead_of_counting_as_income(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2026-03-01", "Shop", "50.00", "GENERAL_MERCHANDISE"),
        ("2026-03-04", "Shop", "-20.00", "GENERAL_MERCHANDISE"),
    )
    march = month(ana.get("/api/reports/summary").json(), "2026-03-01")
    assert (march["income"], march["spending"]) == ("0.00", "30.00")


def test_transfers_and_card_payments_are_kept_out(ana, today, add_transactions):
    card = {"category_detail": "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"}
    add_transactions(
        EMAIL,
        ("2026-03-01", "To savings", "300.00", "TRANSFER_OUT"),
        ("2026-03-01", "From checking", "-300.00", "TRANSFER_IN"),
        ("2026-03-02", "Card payment", "80.00", "LOAN_PAYMENTS", card),
        ("2026-03-02", "Car loan", "210.00", "LOAN_PAYMENTS"),
    )
    march = month(ana.get("/api/reports/summary").json(), "2026-03-01")
    assert march["income"] == "0.00"
    assert march["categories"] == [{"category": "LOAN_PAYMENTS", "amount": "210.00"}]
    assert (march["not_counted_in"], march["not_counted_out"]) == ("300.00", "380.00")


def test_a_loan_accounts_side_of_a_payment_does_not_cancel_it(ana, today, add_transactions):
    add_transactions(EMAIL, ("2026-03-02", "Payment received", "-210.00", "LOAN_PAYMENTS"))
    with system_session() as db:
        db.execute(update(Account).values(type="loan"))
    add_transactions(EMAIL, ("2026-03-02", "Car loan", "210.00", "LOAN_PAYMENTS"))
    march = month(ana.get("/api/reports/summary").json(), "2026-03-01")
    assert (march["spending"], march["not_counted_in"]) == ("210.00", "210.00")


def test_cash_and_check_deposits_count_as_income(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        (
            "2026-03-02",
            "Check deposit",
            "-2000.00",
            "TRANSFER_IN",
            {"category_detail": "TRANSFER_IN_DEPOSIT"},
        ),
        (
            "2026-03-03",
            "From savings",
            "-50.00",
            "TRANSFER_IN",
            {"category_detail": "TRANSFER_IN_ACCOUNT_TRANSFER"},
        ),
    )
    march = month(ana.get("/api/reports/summary").json(), "2026-03-01")
    assert (march["income"], march["not_counted_in"]) == ("2000.00", "50.00")


def test_uncategorized_money_counts_by_direction(ana, today, add_transactions):
    add_transactions(
        EMAIL, ("2026-03-01", "Unknown", "15.00", None), ("2026-03-02", "Gift", "-25.00", None)
    )
    march = month(ana.get("/api/reports/summary").json(), "2026-03-01")
    assert march["income"] == "25.00"
    assert march["categories"] == [{"category": "UNCATEGORIZED", "amount": "15.00"}]


def test_never_adds_different_currencies_together(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2026-03-01", "Market", "10.00", "FOOD_AND_DRINK"),
        ("2026-03-02", "Market", "10.00", "FOOD_AND_DRINK"),
        ("2026-03-03", "Paris cafe", "7.00", "FOOD_AND_DRINK", {"currency": "EUR"}),
    )
    body = ana.get("/api/reports/summary").json()
    assert body["currency"] == "USD"
    assert body["other_currency_count"] == 1
    assert month(body, "2026-03-01")["spending"] == "20.00"


def test_adds_up_what_went_into_savings_accounts(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2026-02-16", "From checking", "-500.00", "TRANSFER_IN"),
        ("2026-03-02", "From checking", "-300.00", "TRANSFER_IN"),
        ("2026-03-04", "To checking", "120.00", "TRANSFER_OUT"),
        ("2026-03-05", "Interest", "-1.50", "INCOME"),
    )
    with system_session() as db:
        db.execute(update(Account).values(subtype="savings", currency="USD"))
    add_transactions(EMAIL, ("2026-03-06", "Market", "10.00", "FOOD_AND_DRINK"))
    body = ana.get("/api/reports/summary").json()
    assert month(body, "2026-02-01")["to_savings"] == "500.00"
    march = month(body, "2026-03-01")
    # Moving money to savings changes neither income nor spending.
    assert (march["to_savings"], march["income"], march["spending"]) == ("181.50", "1.50", "10.00")


def test_covers_the_last_twelve_months(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2025-03-31", "Too old", "1.00", "TRAVEL"),
        ("2025-04-01", "Oldest shown", "2.00", "TRAVEL"),
    )
    body = ana.get("/api/reports/summary").json()
    assert len(body["months"]) == 12
    assert body["months"][0]["month"] == "2025-04-01"
    assert sum(Decimal(item["spending"]) for item in body["months"]) == 2
    # The history started before the first month shown, so that month is complete.
    assert body["history_start"] == "2025-03-31"


def test_current_month_follows_the_visitors_calendar(ana, today, add_transactions):
    add_transactions(EMAIL, ("2026-02-10", "Market", "5.00", "FOOD_AND_DRINK"))

    def last_month(visitor_date: str) -> str:
        response = ana.get("/api/reports/summary", params={"today": visitor_date})
        return response.json()["months"][-1]["month"]

    assert last_month(today.isoformat()) == "2026-03-01"
    # Nobody's calendar is more than a day from the server's, so ignore anything else.
    assert last_month("2031-01-01") == "2026-03-01"


def test_ends_at_the_visitors_month_when_the_bank_is_a_day_ahead(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2026-03-20", "Market", "5.00", "FOOD_AND_DRINK"),
        ("2026-04-01", "Rent", "900.00", "RENT_AND_UTILITIES"),
    )
    body = ana.get("/api/reports/summary").json()
    assert [item["month"] for item in body["months"]] == ["2026-03-01"]


def test_totals_match_the_imported_transactions(ana, connect_bank):
    connect_bank(ana)
    body = ana.get("/api/reports/summary").json()
    with system_session() as db:
        saved = db.scalars(select(Transaction)).all()
    # The savings transfers and card payments. Each pair moves money without spending it.
    moved = [
        row
        for row in saved
        if row.category in NOT_COUNTED or row.category_detail == "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"
    ]
    assert moved and sum(row.amount for row in moved) == 0
    shown = {item["month"][:7] for item in body["months"]}
    saved = [row for row in saved if row not in moved and row.date.isoformat()[:7] in shown]
    for item in body["months"]:
        rows = [row for row in saved if row.date.isoformat()[:7] == item["month"][:7]]
        assert Decimal(item["income"]) == -sum(r.amount for r in rows if r.category == "INCOME")
        assert Decimal(item["spending"]) == sum(r.amount for r in rows if r.category != "INCOME")
        assert Decimal(item["spending"]) == sum(Decimal(c["amount"]) for c in item["categories"])
    assert sum(Decimal(m["spending"]) - Decimal(m["income"]) for m in body["months"]) == sum(
        row.amount for row in saved
    )


def test_reports_never_include_another_user(ana, today, signed_up, add_transactions):
    bo = signed_up("bo@example.com")
    add_transactions(
        "bo@example.com",
        *[(f"2026-0{n}-05", "Streamly", "15.99", "ENTERTAINMENT") for n in (1, 2, 3)],
    )
    assert ana.get("/api/reports/summary").json()["months"] == []
    assert ana.get("/api/reports/recurring").json()["items"] == []
    assert len(bo.get("/api/reports/recurring").json()["items"]) == 1


def test_reports_need_a_login(ana):
    ana.cookies.clear()
    assert ana.get("/api/reports/summary").status_code == 401
    assert ana.get("/api/reports/recurring").status_code == 401


def test_recurring_leaves_out_income_and_transfers(ana, today, add_transactions):
    days = ("2026-01-05", "2026-02-05", "2026-03-05")
    add_transactions(
        EMAIL,
        *[(day, "Payroll", "-1840.00", "INCOME") for day in days],
        *[(day, "To savings", "100.00", "TRANSFER_OUT") for day in days],
        *[(day, "Streamly", "15.99", "ENTERTAINMENT") for day in days],
    )
    body = ana.get("/api/reports/recurring").json()
    assert body["items"] == [
        {
            "name": "Streamly",
            "category": "ENTERTAINMENT",
            "amount": "15.99",
            "previous_amount": None,
            "varies": False,
            "every": "month",
            "last_date": "2026-03-05",
            "next_date": "2026-04-05",
            "monthly_cost": "15.99",
        }
    ]
    assert body["monthly_total"] == "15.99"


def test_finds_exactly_the_sample_banks_monthly_bills(ana, today, connect_bank, monkeypatch):
    # The sample bank invents purchases from the connection's id and the date. Fix both, or a
    # few lucky purchases could look like a monthly bill on some runs.
    monkeypatch.setattr("tests.sample_bank.sample_today", lambda: today)
    monkeypatch.setattr(
        "tests.sample_bank.SampleBank.exchange_public_token", lambda *_: ("access-sample", "sample")
    )
    connect_bank(ana)
    body = ana.get("/api/reports/recurring").json()
    assert {item["name"] for item in body["items"]} == {
        "Maple Street Apartments",
        "Cedar Valley Electric",
        "Streamly",
        "Boxwood Cloud Storage",
        "Brightline Internet",
        "Peak Fitness",
    }
    steady = [Decimal(item["amount"]) for item in body["items"] if not item["varies"]]
    # Rent, internet, and three subscriptions at their March 2026 prices.
    assert sum(steady) == Decimal("1250.00") + 59 + Decimal("13.99") + Decimal("4.99") + 34
