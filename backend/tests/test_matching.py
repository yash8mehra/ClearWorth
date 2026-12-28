import datetime as dt
import uuid
from decimal import Decimal

from app.matching import Item, find_matches, find_same_accounts, place

BANK, OTHER_BANK, PAYPAL = (uuid.UUID(int=number) for number in (1, 2, 3))
PLACES = {
    BANK: place(BANK, "Bank of America", "4821", "checking"),
    OTHER_BANK: place(OTHER_BANK, "Chase", None, "checking"),
    PAYPAL: place(PAYPAL, "PayPal", None, "wallet"),
}


def item(account, day, amount, name, category=None, **extra) -> Item:
    return Item(
        id=uuid.uuid4(),
        account_id=account,
        date=dt.date(2026, 3, day),
        amount=Decimal(amount),
        currency=extra.pop("currency", "USD"),
        name=name,
        merchant=name,
        category=category,
        **extra,
    )


def found(*items, **options) -> list[tuple[str, bool]]:
    return [(match.kind, match.sure) for match in find_matches(items, PLACES, **options)]


def test_both_sides_say_transfer():
    out = item(BANK, 1, "300", "Online transfer", "TRANSFER_OUT")
    back = item(OTHER_BANK, 3, "-300", "Deposit", "TRANSFER_IN")
    assert found(out, back) == [("transfer", True)]


def test_the_same_amount_alone_is_a_coincidence():
    assert found(item(BANK, 1, "50", "Shoes"), item(OTHER_BANK, 1, "-50", "Refund")) == []


def test_pay_is_not_a_transfer_from_an_account_with_the_same_amount():
    out = item(BANK, 1, "300", "Transfer", "TRANSFER_OUT")
    assert found(out, item(OTHER_BANK, 1, "-300", "Payroll", "INCOME")) == []


def test_one_side_that_says_transfer_is_a_question():
    out = item(BANK, 1, "300", "Transfer", "TRANSFER_OUT")
    assert found(out, item(OTHER_BANK, 2, "-300", "Deposit 81")) == [("transfer", False)]


def test_too_far_apart_or_in_one_account_or_another_currency():
    out = item(BANK, 1, "300", "Transfer", "TRANSFER_OUT")
    for other in (
        item(OTHER_BANK, 7, "-300", "Transfer", "TRANSFER_IN"),
        item(BANK, 1, "-300", "Transfer", "TRANSFER_IN"),
        item(OTHER_BANK, 1, "-300", "Transfer", "TRANSFER_IN", currency="EUR"),
        item(OTHER_BANK, 1, "-300.01", "Transfer", "TRANSFER_IN"),
    ):
        assert found(out, other) == []


def test_two_accounts_that_fit_equally_well_are_a_question():
    out = item(BANK, 1, "300", "Transfer", "TRANSFER_OUT")
    rivals = [
        item(account, 2, "-300", "Transfer", "TRANSFER_IN") for account in (OTHER_BANK, PAYPAL)
    ]
    assert found(out, *rivals) == [("transfer", False)]


def test_each_line_is_used_once_and_the_nearest_wins():
    outs = [item(BANK, day, "100", "Transfer", "TRANSFER_OUT") for day in (1, 4)]
    backs = [item(OTHER_BANK, day, "-100", "Transfer", "TRANSFER_IN") for day in (2, 5)]
    pairs = find_matches([*outs, *backs], PLACES)
    assert {(pair.first.id, pair.second.id) for pair in pairs} == {
        (outs[0].id, backs[0].id),
        (outs[1].id, backs[1].id),
    }


def test_purchase_through_an_app_that_the_bank_paid():
    bank = item(BANK, 2, "45", "PAYPAL INST XFER CANVA")
    app = item(PAYPAL, 1, "45", "Canva", "GENERAL_MERCHANDISE")
    (match,) = find_matches([bank, app], PLACES)
    assert (match.kind, match.sure) == ("duplicate", True)
    # The app's line is the one that keeps counting, because it names the shop.
    assert match.first == bank


def test_the_same_purchase_without_the_shops_name_is_a_question():
    bank = item(BANK, 2, "45", "PAYPAL INST XFER 4029")
    assert found(bank, item(PAYPAL, 1, "45", "Canva")) == [("duplicate", False)]


def test_an_app_purchase_and_an_unrelated_bank_purchase():
    assert found(item(BANK, 1, "45", "Shoes"), item(PAYPAL, 1, "45", "Canva")) == []


def test_one_shop_in_two_accounts_is_asked_about_once():
    a = item(BANK, 1, "9.99", "Streamly", "ENTERTAINMENT")
    b = item(OTHER_BANK, 1, "9.99", "Streamly", "ENTERTAINMENT")
    assert found(a, b) == [("duplicate", False)]
    separate = {(*sorted((BANK, OTHER_BANK)), " streamly ", Decimal("9.99"))}
    assert found(a, b, separate=separate) == []


def test_a_new_category_on_the_line_that_counts_changes_nothing():
    bank = item(BANK, 2, "45", "PAYPAL INST XFER CANVA")
    app = item(PAYPAL, 1, "45", "Canva", "ENTERTAINMENT", chosen=True)
    assert found(bank, app) == [("duplicate", True)]


def test_a_purchase_that_should_not_count_is_still_the_banks_line_too():
    bank = item(BANK, 2, "45", "PAYPAL INST XFER CANVA")
    assert found(bank, item(PAYPAL, 1, "45", "Canva", "TRANSFER")) == [("duplicate", True)]
    # What the app itself calls a transfer isn't a purchase.
    assert found(bank, item(PAYPAL, 1, "45", "Canva", "TRANSFER_OUT")) == []


def test_a_guess_does_not_break_up_a_sure_pair():
    bank = item(BANK, 2, "45", "PAYPAL INST XFER CANVA")
    app = item(PAYPAL, 1, "45", "Canva", "GENERAL_MERCHANDISE")
    savings = item(OTHER_BANK, 2, "-45", "Transfer from CHK", "TRANSFER_IN")
    assert found(bank, app, savings) == [("duplicate", True)]


def test_what_an_app_took_for_a_purchase_belongs_with_the_banks_line():
    bank = item(BANK, 3, "45", "PAYPAL INST XFER CANVA")
    app = item(PAYPAL, 3, "45", "Canva", "GENERAL_MERCHANDISE")
    funding = item(PAYPAL, 1, "-45", "Bank Deposit to PP Account", "TRANSFER_IN")
    (match,) = find_matches([bank, app, funding], PLACES)
    assert (match.kind, match.sure, match.second) == ("transfer", True, funding)


def test_one_account_that_is_here_twice():
    def lines(account, days, shift=0):
        return [item(account, day + shift, f"{day}.50", f"Shop {account}") for day in days]

    long, short = lines(BANK, range(1, 25)), lines(OTHER_BANK, range(5, 15), shift=1)
    assert find_same_accounts([*long, *short], PLACES) == [(BANK, OTHER_BANK)]
    # Too few to say, and different amounts.
    assert find_same_accounts([*long, *short[:7]], PLACES) == []
    others = [item(OTHER_BANK, day, f"{day}.99", "Shop") for day in range(1, 25)]
    assert find_same_accounts([*long, *others], PLACES) == []


def test_an_app_can_be_here_twice_but_is_never_the_bank_that_paid():
    other_app = uuid.UUID(int=4)
    places = PLACES | {other_app: place(other_app, "PayPal", None, "wallet")}
    lines = {
        account: [item(account, day, f"{day}.50", f"Shop {account}") for day in range(1, 15)]
        for account in (BANK, PAYPAL, other_app)
    }
    assert find_same_accounts([*lines[BANK], *lines[PAYPAL]], places) == []
    both = [*lines[PAYPAL], *lines[other_app]]
    assert find_same_accounts(both, places) == [(PAYPAL, other_app)]


def test_rejected_pairs_stay_apart():
    out = item(BANK, 1, "300", "Transfer", "TRANSFER_OUT")
    back = item(OTHER_BANK, 1, "-300", "Transfer", "TRANSFER_IN")
    assert found(out, back, rejected={(out.id, back.id)}) == []


def test_a_category_the_user_picked_is_not_overruled_without_asking():
    out = item(BANK, 1, "300", "PayPal", "TRAVEL", chosen=True)
    back = item(PAYPAL, 1, "-300", "Add funds", "TRANSFER_IN")
    assert found(out, back) == [("transfer", False)]


def test_cash_from_a_machine_is_not_a_transfer_between_accounts():
    out = item(BANK, 1, "100", "ATM", "TRANSFER_OUT", detail="TRANSFER_OUT_WITHDRAWAL")
    back = item(OTHER_BANK, 2, "-100", "ATM", "TRANSFER_IN", detail="TRANSFER_IN_DEPOSIT")
    assert found(out, back) == []
