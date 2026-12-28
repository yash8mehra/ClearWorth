import datetime as dt
from decimal import Decimal

from app.recurring import Charge, find_recurring

TODAY = dt.date(2026, 3, 20)


def charges(name: str, *items: tuple[str, str]) -> list[Charge]:
    return [
        Charge(dt.date.fromisoformat(date), name, "ENTERTAINMENT", Decimal(amount))
        for date, amount in items
    ]


def every(name: str, amount: str, start: str, days: int, count: int) -> list[Charge]:
    first = dt.date.fromisoformat(start)
    dates = [(first + dt.timedelta(days=days * n)).isoformat() for n in range(count)]
    return charges(name, *[(date, amount) for date in dates])


def monthly(name: str, *amounts: str) -> list[Charge]:
    """Charges on the 5th of each month, the last one in March 2026."""
    march = 2026 * 12 + 2
    months = range(march - len(amounts) + 1, march + 1)
    dates = [dt.date(n // 12, n % 12 + 1, 5).isoformat() for n in months]
    return charges(name, *zip(dates, amounts, strict=True))


def test_finds_each_kind_of_schedule():
    found = find_recurring(
        every("Weekly box", "12.00", "2026-02-20", 7, 4)
        + every("Cleaner", "60.00", "2026-01-30", 14, 4)
        + charges("Gym", ("2026-01-18", "34"), ("2026-02-18", "34"), ("2026-03-18", "34"))
        + charges("Water", ("2025-09-10", "90"), ("2025-12-10", "90"), ("2026-03-10", "90")),
        TODAY,
    )
    assert {(item.name, item.every, item.monthly_cost) for item in found} == {
        ("Weekly box", "week", Decimal("52.00")),
        ("Cleaner", "two weeks", Decimal("130.00")),
        ("Gym", "month", Decimal("34.00")),
        ("Water", "three months", Decimal("30.00")),
    }


def test_ignores_irregular_visits_and_too_few_charges():
    irregular = charges(
        "Cafe", ("2026-02-01", "5"), ("2026-02-03", "5"), ("2026-02-20", "5"), ("2026-03-09", "5")
    )
    twice = charges("Cinema", ("2026-02-10", "20"), ("2026-03-10", "20"))
    assert find_recurring(irregular + twice, TODAY) == []


def test_ignores_monthly_visits_with_unrelated_amounts():
    shop = charges("Shop", ("2026-01-10", "12"), ("2026-02-10", "80"), ("2026-03-10", "31"))
    assert find_recurring(shop, TODAY) == []


def test_reports_a_price_change():
    [item] = find_recurring(
        charges(
            "Streamly", ("2026-01-05", "15.99"), ("2026-02-05", "15.99"), ("2026-03-05", "17.99")
        ),
        TODAY,
    )
    assert (item.amount, item.previous_amount) == (Decimal("17.99"), Decimal("15.99"))
    assert not item.varies


def test_stops_mentioning_a_price_change_once_the_new_price_is_steady():
    [item] = find_recurring(monthly("Streamly", "15.99", "15.99", "17.99", "17.99"), TODAY)
    assert (item.amount, item.previous_amount) == (Decimal("17.99"), None)
    assert not item.varies


def test_follows_a_steady_bill_through_a_large_price_rise():
    [item] = find_recurring(monthly("App", "10", "10", "10", "15"), TODAY)
    assert (item.amount, item.previous_amount) == (Decimal("15"), Decimal("10"))
    assert item.next_date == dt.date(2026, 4, 5)
    [item] = find_recurring(monthly("App", "10", "10", "10", "15", "15"), TODAY)
    assert (item.amount, item.previous_amount) == (Decimal("15"), None)


def test_finds_a_bill_that_swings_with_the_seasons():
    [item] = find_recurring(monthly("Power", "60", "95", "120", "115", "80"), TODAY)
    assert item.varies
    assert item.amount == Decimal("94")


def test_finds_a_subscription_that_was_paused_and_restarted():
    before = charges("App", ("2025-06-05", "9"), ("2025-07-05", "9"))
    [item] = find_recurring(before + monthly("App", "9", "9", "9", "9"), TODAY)
    assert item.next_date == dt.date(2026, 4, 5)


def test_finds_a_subscription_among_other_purchases():
    purchases = charges("Shop", ("2025-12-20", "31"), ("2026-01-09", "12"), ("2026-02-17", "54"))
    [item] = find_recurring(purchases + monthly("Shop", "14.99", *["14.99"] * 3), TODAY)
    assert item.amount == Decimal("14.99")


def test_needs_more_proof_when_other_charges_do_not_fit():
    rides = charges("Transit", ("2026-01-20", "4.10"), ("2026-02-11", "5.20"))
    assert find_recurring(rides + monthly("Transit", "3.51", "3.51", "3.51"), TODAY) == []


def test_ignores_weekly_shopping_with_different_totals():
    totals = zip(range(6), ("60", "90", "70", "100", "65", "85"), strict=True)
    start = dt.date(2026, 2, 10)
    shop = [((start + dt.timedelta(days=7 * n)).isoformat(), amount) for n, amount in totals]
    assert find_recurring(charges("Market", *shop), TODAY) == []


def test_says_when_a_bill_is_different_each_time():
    [item] = find_recurring(
        charges("Power", ("2026-01-05", "61.20"), ("2026-02-05", "70.10"), ("2026-03-05", "66.00")),
        TODAY,
    )
    assert item.varies
    assert item.previous_amount is None


def test_drops_a_subscription_that_stopped():
    old = charges("Old app", ("2025-11-02", "9"), ("2025-12-02", "9"), ("2026-01-02", "9"))
    assert find_recurring(old, TODAY) == []


def test_separates_two_subscriptions_from_one_company():
    found = find_recurring(
        charges("Appstore", ("2026-01-03", "2.99"), ("2026-02-03", "2.99"), ("2026-03-03", "2.99"))
        + charges(
            "Appstore", ("2026-01-11", "9.99"), ("2026-02-11", "9.99"), ("2026-03-11", "9.99")
        ),
        TODAY,
    )
    assert [item.amount for item in found] == [Decimal("9.99"), Decimal("2.99")]


def test_treats_reference_numbers_as_the_same_company():
    found = find_recurring(
        charges("ACME INS #1041", ("2026-01-05", "40"))
        + charges("ACME INS #2210", ("2026-02-05", "40"))
        + charges("Acme Ins #3307", ("2026-03-05", "40")),
        TODAY,
    )
    assert len(found) == 1


def test_next_date_handles_short_months():
    [item] = find_recurring(
        charges("Rent", ("2025-11-30", "9"), ("2025-12-31", "9"), ("2026-01-31", "9")),
        dt.date(2026, 2, 5),
    )
    assert item.next_date == dt.date(2026, 2, 28)
    [item] = find_recurring(
        charges("Rent", ("2025-12-31", "9"), ("2026-01-31", "9"), ("2026-02-28", "9")), TODAY
    )
    assert item.next_date == dt.date(2026, 3, 31)
