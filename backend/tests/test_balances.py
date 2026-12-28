import datetime as dt
from decimal import Decimal

import pytest
from sqlalchemy import select, update

from app.balances import AccountHistory, daily_balances, is_plausible
from app.db import system_session
from app.models import Account, Transaction

EMAIL = "ana@example.com"
TODAY = dt.date(2026, 3, 20)


def day(text: str) -> dt.date:
    return dt.date.fromisoformat(f"2026-{text}")


def test_goes_back_from_todays_balance():
    account = AccountHistory(
        owed=False,
        current=Decimal("100"),
        out_by_day={day("03-20"): Decimal("30"), day("03-19"): Decimal("-500")},
    )
    assert daily_balances(account, day("03-18"), TODAY) == {
        day("03-20"): Decimal("100"),
        day("03-19"): Decimal("130"),
        day("03-18"): Decimal("-370"),
    }


def test_spending_raises_what_a_card_owes():
    account = AccountHistory(
        owed=True, current=Decimal("80"), out_by_day={day("03-20"): Decimal("30")}
    )
    assert daily_balances(account, day("03-19"), TODAY)[day("03-19")] == Decimal("50")


def test_a_transaction_dated_tomorrow_is_already_in_the_balance():
    account = AccountHistory(
        owed=False, current=Decimal("100"), out_by_day={day("03-21"): Decimal("10")}
    )
    assert daily_balances(account, day("03-19"), TODAY)[day("03-19")] == Decimal("110")


def test_a_balance_far_on_the_wrong_side_is_not_plausible():
    assert is_plausible({TODAY: Decimal("-200")})
    assert not is_plausible({TODAY: Decimal("5"), day("01-01"): Decimal("-1500")})


@pytest.fixture
def ana(signed_up):
    return signed_up(EMAIL)


@pytest.fixture
def today(monkeypatch):
    monkeypatch.setattr("app.routes.reports.server_today", lambda: TODAY)
    return TODAY


def set_balance(amount: str, **changes) -> None:
    with system_session() as db:
        db.execute(update(Account).values(current_balance=amount, currency="USD", **changes))


def test_empty_account_has_no_graph(ana):
    assert ana.get("/api/reports/balances").json()["points"] == []


def test_points_hold_the_balance_income_and_spending(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2026-03-18", "Market", "20.00", "FOOD_AND_DRINK"),
        ("2026-03-19", "Payroll", "-500.00", "INCOME"),
        ("2026-03-20", "Market", "30.00", "FOOD_AND_DRINK"),
        ("2026-03-20", "Not posted", "9.00", "FOOD_AND_DRINK", {"pending": True}),
    )
    set_balance("1000.00")
    points = ana.get("/api/reports/balances").json()["points"]
    assert [(p["cash"], p["income"], p["spending"]) for p in points] == [
        ("530.00", "0.00", "20.00"),
        ("1030.00", "500.00", "0.00"),
        # Pending spending is counted as spending, but isn't in the bank's balance yet.
        ("1000.00", "0.00", "39.00"),
    ]


def test_accounts_that_do_not_add_up_are_named_instead(ana, today, add_transactions):
    add_transactions(
        EMAIL,
        ("2026-03-09", "Market", "5.00", "FOOD_AND_DRINK"),
        ("2026-03-10", "Payroll", "-9000.00", "INCOME"),
    )
    set_balance("100.00")
    body = ana.get("/api/reports/balances").json()
    assert [(a["name"], a["reason"]) for a in body["left_out"]] == [("Checking", "history")]
    assert {p["cash"] for p in body["points"]} == {"0.00"}

    set_balance("100.00", type="loan")
    assert ana.get("/api/reports/balances").json()["left_out"][0]["reason"] == "type"


def test_starts_when_every_bank_has_history(ana, today, add_transactions):
    add_transactions(EMAIL, ("2025-06-01", "Market", "5.00", "FOOD_AND_DRINK"))
    add_transactions(EMAIL, ("2026-03-01", "Market", "5.00", "FOOD_AND_DRINK"))
    body = ana.get("/api/reports/balances").json()
    assert body["points"][0]["date"] == "2026-03-01"
    assert body["starts_with"] == "Test Bank"


def test_sample_history_adds_up_to_the_balances_it_reports(ana, connect_bank):
    connect_bank(ana)
    accounts = ana.get("/api/connections").json()["connections"][0]["accounts"]
    by_type = {account["subtype"]: Decimal(account["current_balance"]) for account in accounts}
    body = ana.get("/api/reports/balances").json()
    assert body["left_out"] == []
    first, last = body["points"][0], body["points"][-1]
    assert Decimal(last["cash"]) == by_type["checking"] + by_type["savings"]
    assert Decimal(last["owed"]) == by_type["credit card"]
    # Every dollar that arrived or left explains the change between the ends of the graph.
    with system_session() as db:
        rows = db.scalars(select(Transaction)).all()
    moved = -sum(row.amount for row in rows if row.date.isoformat() > first["date"])
    assert (Decimal(last["cash"]) - Decimal(last["owed"])) - (
        Decimal(first["cash"]) - Decimal(first["owed"])
    ) == moved
    assert sum(Decimal(p["spending"]) - Decimal(p["income"]) for p in body["points"]) == sum(
        row.amount for row in rows
    )


def test_later_syncs_keep_every_past_day_right(ana, connect_bank, run_worker, monkeypatch):
    # The bank's day can be behind the server's, and more transactions arrive before anyone looks.
    now = dt.datetime.now(dt.UTC).date()
    monkeypatch.setattr("tests.sample_bank.sample_today", lambda: now - dt.timedelta(days=1))
    connection = connect_bank(ana)
    later = now + dt.timedelta(days=20)
    monkeypatch.setattr("tests.sample_bank.sample_today", lambda: later)
    monkeypatch.setattr("app.routes.reports.server_today", lambda: later)
    ana.post(f"/api/connections/{connection}/sync")
    run_worker()

    points = ana.get("/api/reports/balances").json()["points"]
    with system_session() as db:
        rows = db.scalars(select(Transaction)).all()
    moved = {}
    for row in rows:
        moved[row.date.isoformat()] = moved.get(row.date.isoformat(), 0) - row.amount
    held = [Decimal(point["cash"]) - Decimal(point["owed"]) for point in points]
    for before, after, point in zip(held, held[1:], points[1:], strict=False):
        assert after - before == moved.get(point["date"], 0), point["date"]


def test_one_account_can_be_shown_alone(ana, connect_bank):
    connect_bank(ana)
    accounts = ana.get("/api/connections").json()["connections"][0]["accounts"]
    card = next(account for account in accounts if account["type"] == "credit")
    body = ana.get("/api/reports/balances", params={"account_id": card["id"]}).json()
    assert body["points"][-1]["owed"] == card["current_balance"]
    assert {p["cash"] for p in body["points"]} == {"0.00"}
