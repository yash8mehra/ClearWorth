import datetime as dt
from decimal import Decimal

from app.forecast import Spending, add_months
from app.recurring import Charge
from app.tips import find_tips

START = dt.date(2025, 9, 1)
TODAY = dt.date(2026, 3, 20)


def monthly(name: str, day: int, amounts, category="FOOD_AND_DRINK") -> list[Charge]:
    return [
        Charge(add_months(START, n).replace(day=day), name, category, Decimal(amount))
        for n, amount in enumerate(amounts)
    ]


def tips(charges, budgets=None):
    return find_tips(Spending(charges, START, TODAY), budgets or {})


def test_a_subscription_that_went_up_shows_the_cost_per_year():
    (tip,) = tips(monthly("Streamly", 5, ["13.99"] * 5 + ["15.99"] * 2))
    assert (tip.kind, tip.name, tip.date) == ("price_rise", "Streamly", dt.date(2026, 2, 5))
    assert (tip.compared_with, tip.amount, tip.difference) == (
        Decimal("13.99"),
        Decimal("15.99"),
        Decimal("24.00"),
    )


def test_a_lower_or_old_price_change_is_not_a_tip():
    assert tips(monthly("Streamly", 5, ["15.99"] * 5 + ["13.99"] * 2)) == []
    assert tips(monthly("Streamly", 5, ["13.99"] + ["15.99"] * 6)) == []


def test_a_category_above_its_usual_total_by_this_day():
    charges = [
        *monthly("Market", 10, [100, 105, 95, 100, 102, 98, 180]),
        # After the 20th, so it isn't part of the comparison.
        *monthly("Late shop", 25, [300, 310, 290, 305, 295, 300]),
    ]
    (tip,) = tips(charges)
    assert (tip.kind, tip.amount, tip.compared_with) == ("above_usual", 180, 100)
    assert (tip.difference, tip.based_on) == (80, 6)


def test_a_budget_on_course_to_go_over():
    charges = monthly("Market", 10, [100] * 7) + monthly("Late shop", 25, [60] * 6)
    (tip,) = tips(charges, {"FOOD_AND_DRINK": Decimal("150")})
    assert (tip.kind, tip.amount, tip.compared_with, tip.difference) == (
        "over_budget",
        160,
        150,
        10,
    )
    assert tips(charges, {"FOOD_AND_DRINK": Decimal("170")}) == []


def test_one_charge_far_above_what_a_shop_usually_costs():
    (tip,) = tips(monthly("Garage", 12, [40, 41, 39, 40, 42, 38, 260], "TRANSPORTATION"))[:1]
    assert tip.kind == "above_usual"
    found = tips(monthly("Garage", 12, [40, 41, 39, 40, 42, 38, 260], "TRANSPORTATION"))
    assert found[-1].kind == "large_charge"
    assert (found[-1].compared_with, found[-1].based_on) == (40, 6)
