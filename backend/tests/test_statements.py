import datetime as dt
from decimal import Decimal

import pytest

from app.categories import CARD_PAYMENT, DEPOSIT
from app.statements import FAILED, HOLD, UNREADABLE, StatementError, read_statement
from tests.statements import BOFA, CASH_APP, PAYPAL

TODAY = dt.date(2026, 3, 28)


def read(text: str, **options):
    return read_statement(text, TODAY, **options)


def plain(*rows: str, header: str = "Date,Description,Amount") -> str:
    return "\n".join([header, *rows])


def test_bank_of_america():
    statement = read(BOFA)
    assert statement.institution == "Bank of America"
    balance = statement.balances["USD"]
    assert (balance.after, balance.date) == (Decimal("3451.61"), dt.date(2026, 3, 23))
    assert len(statement.lines) == 9
    pay, rent, food, spotify, *_ = statement.lines
    assert (pay.amount, pay.category, pay.merchant) == (Decimal("-2400.00"), "INCOME", "ACME CORP")
    assert (rent.amount, rent.merchant) == (Decimal("1200.00"), "OAKWOOD APARTMENTS")
    assert food.merchant == "TRADER JOE'S"
    assert spotify.merchant == "PAYPAL SPOTIFY"


def test_bank_of_america_newest_first():
    head, rows = BOFA.split("Running Bal.\n")
    newest_first = "\n".join(reversed(rows.splitlines()))
    statement = read(f"{head}Running Bal.\n{newest_first}\n")
    assert statement.balances["USD"].after == Decimal("3451.61")


def test_balance_when_everything_is_on_one_day():
    header = "Date,Description,Amount,Running Bal."
    rows = ["03/03/2026,A,10.00,110.00", "03/03/2026,B,5.00,115.00"]
    assert read(plain(*rows, header=header)).balances["USD"].after == Decimal("115.00")
    assert read(plain(*reversed(rows), header=header)).balances["USD"].after == Decimal("115.00")


def test_bank_of_america_card():
    header = "Posted Date,Reference Number,Payee,Address,Amount"
    text = plain(
        '03/02/2026,2401,"BLUE BOTTLE COFFEE",SF CA,-6.50',
        '03/05/2026,2402,"BA ELECTRONIC PAYMENT",,250.00',
        header=header,
    )
    coffee, payment = read(text).lines
    assert (coffee.amount, coffee.category) == (Decimal("6.50"), None)
    assert (payment.amount, payment.detail) == (Decimal("-250.00"), CARD_PAYMENT)


def test_paypal():
    statement = read(PAYPAL)
    assert statement.institution == "PayPal"
    assert statement.balances["USD"].after == Decimal("394.37")
    assert statement.left_out == {FAILED: 1}
    found = [(line.name, str(line.amount), line.category) for line in statement.lines]
    assert found == [
        ("Birch Studio", "-500.00", "INCOME"),
        ("PayPal fee, Birch Studio", "17.95", "BANK_FEES"),
        ("Bank Deposit to PP Account", "-11.99", "TRANSFER_IN"),
        ("Spotify", "11.99", "GENERAL_MERCHANDISE"),
        ("General Withdrawal", "300.00", "TRANSFER_OUT"),
        ("Canva", "45.00", "GENERAL_MERCHANDISE"),
        ("Supply Mill", "25.00", "GENERAL_MERCHANDISE"),
        ("Harbor Cafe", "-220.00", "INCOME"),
        ("PayPal fee, Harbor Cafe", "7.68", "BANK_FEES"),
    ]


def test_paypal_holds_and_columns_in_another_order():
    text = (
        "Transaction ID,Net,Gross,Fee,Currency,Status,Type,Name,Date,Balance Impact\n"
        "A1,-20.00,-20.00,0.00,USD,Completed,General Authorization,Shop,03/02/2026,Memo\n"
        "A2,-20.00,-20.00,0.00,USD,Pending,Express Checkout Payment,Shop,03/02/2026,Debit\n"
        "A3,8.00,8.00,0.00,EUR,Completed,Payment Refund,Shop,03/03/2026,Credit\n"
    )
    statement = read(text)
    assert statement.left_out == {HOLD: 1}
    pending, refund = statement.lines
    assert pending.pending
    # Money back on a purchase isn't income.
    assert (refund.category, refund.currency) == ("GENERAL_MERCHANDISE", "EUR")


CONVERTED = (
    "Transaction ID,Reference Txn ID,Date,Time,Name,Type,Status,Currency,Gross,Fee,Net,Balance\n"
    "D1,B1,03/09/2026,10:00:00,,Bank Deposit to PP Account,Completed,USD,22.00,0.00,22.00,22.00\n"
    "B1,,03/09/2026,10:00:00,Kaufhaus,Express Checkout Payment,Completed,EUR,-20.00,0.00,-20.00,0\n"
    "C1,B1,03/09/2026,10:00:00,,General Currency Conversion,Completed,USD,-22.00,0.00,-22.00,0.00\n"
    "C2,B1,03/09/2026,10:00:00,,General Currency Conversion,Completed,EUR,20.00,0.00,20.00,20.00\n"
)


def test_paypal_purchase_in_another_currency_gets_what_it_cost():
    statement = read(CONVERTED)
    _, purchase = statement.lines
    assert (purchase.amount, purchase.currency) == (Decimal("22.00"), "USD")
    assert (purchase.merchant, purchase.name) == ("Kaufhaus", "Kaufhaus, 20.00 EUR")
    # An earlier version saved the two rows of the conversion.
    assert len(statement.gone) == 2


@pytest.mark.parametrize("parent", ["B1", "R1"], ids=["the purchase", "the refund"])
@pytest.mark.parametrize("newest_first", [False, True])
def test_paypal_refund_in_another_currency_leaves_the_purchase_alone(parent, newest_first):
    """Whichever of the two its conversion names."""
    head, *rows = CONVERTED.splitlines()
    end = "03/12/2026,10:00:00"
    rows += [
        f"R1,B1,{end},Kaufhaus,Payment Refund,Completed,EUR,20.00,0.00,20.00,20.00",
        f"C3,{parent},{end},,General Currency Conversion,Completed,EUR,-20.00,0.00,-20.00,0.00",
        f"C4,{parent},{end},,General Currency Conversion,Completed,USD,21.50,0.00,21.50,21.50",
    ]
    lines = read("\n".join([head, *(reversed(rows) if newest_first else rows)])).lines
    found = {(line.merchant, str(line.amount), line.currency) for line in lines}
    assert found == {
        ("Bank Deposit to PP Account", "-22.00", "USD"),
        ("Kaufhaus", "22.00", "USD"),
        ("Kaufhaus", "-21.50", "USD"),
    }


def test_paypal_income_in_another_currency_keeps_its_fee_apart():
    text = (
        "Transaction ID,Reference Txn ID,Date,Time,Name,Type,Status,Currency,Gross,Fee,Net\n"
        "B1,,03/09/2026,10:00:00,Studio,Website Payment,Completed,EUR,100.00,-4.00,96.00\n"
        "C1,B1,03/09/2026,10:00:00,,General Currency Conversion,Completed,EUR,-96.00,0.00,-96.00\n"
        "C2,B1,03/09/2026,10:00:00,,General Currency Conversion,Completed,USD,104.00,0.00,104.00\n"
    )
    income, fee = read(text).lines
    assert (income.amount, income.category) == (Decimal("-108.33"), "INCOME")
    assert (fee.amount, fee.category) == (Decimal("4.33"), "BANK_FEES")
    assert {income.currency, fee.currency} == {"USD"}


def test_a_conversion_that_fits_no_payment_stays():
    lines = read(CONVERTED.replace("EUR,20.00,0.00,20.00", "EUR,30.00,0.00,30.00")).lines
    assert [line.currency for line in lines] == ["USD", "EUR", "USD", "EUR"]


def test_rows_that_failed_are_named_so_an_earlier_file_can_be_corrected():
    assert len(read(PAYPAL).gone) == 2  # the payment, and the fee it could have had
    assert len(read(CASH_APP).gone) == 2


def test_cash_app():
    statement = read(CASH_APP)
    assert statement.institution == "Cash App"
    assert statement.balances == {}
    assert statement.left_out == {FAILED: 1}
    received, sent, out = statement.lines
    assert (received.name, received.amount) == ("Jordan Fox, tutoring", Decimal("-80.00"))
    assert (received.category, received.paid_from) == ("INCOME", None)
    assert (sent.amount, sent.category) == (Decimal("20.00"), None)
    assert (out.amount, out.category, out.paid_from) == (Decimal("150.00"), "TRANSFER_OUT", None)


def test_cash_app_payment_from_a_linked_card():
    text = CASH_APP.replace("pizza,Riley Park,Your Cash", "pizza,Riley Park,Visa Debit 1234")
    assert read(text).lines[1].paid_from == "Visa Debit 1234"


def test_plain_columns_from_any_bank():
    statement = read(plain("2026-03-01,Cafe,-4.50", "2026-03-02,ATM deposit,20"))
    cafe, deposit = statement.lines
    assert statement.institution is None
    assert (cafe.date, cafe.amount) == (dt.date(2026, 3, 1), Decimal("4.50"))
    assert deposit.detail == DEPOSIT


def test_plain_columns_can_be_flipped():
    assert read(plain("2026-03-01,Cafe,4.50"), flip=True).lines[0].amount == Decimal("4.50")
    # A known provider's signs are known too.
    assert read(BOFA, flip=True).lines == read(BOFA).lines


def test_flipped_cash_machine_lines_are_what_they_say():
    text = plain("2026-03-01,ATM WITHDRAWAL,100", "2026-03-02,ATM DEPOSIT,-40")
    out, back = read(text, flip=True).lines
    assert (out.amount, out.detail) == (Decimal("100.00"), "TRANSFER_OUT_WITHDRAWAL")
    assert (back.amount, back.detail) == (Decimal("-40.00"), DEPOSIT)
    # So that the same row with another choice is corrected, and not added.
    assert [line.key for line in read(text).lines] == [out.key, back.key]


@pytest.mark.parametrize(
    ("row", "currency"),
    [("X,-1,GBP", "GBP"), ('X,"-12,50 €",', "EUR"), ("X,-£3.00,", "GBP"), ("X,-1,", "CAD")],
)
def test_plain_columns_in_other_currencies(row, currency):
    text = plain(f"2026-03-01,{row}", header="Date,Name,Amount,Currency")
    assert read(text, currency="CAD").lines[0].currency == currency


def test_a_short_first_row_does_not_hide_a_column():
    statement = read(plain("2026-03-01,Opening", "2026-03-02,Cafe,-4"))
    assert [line.name for line in statement.lines] == ["Cafe"]
    assert statement.left_out == {UNREADABLE: 1}


def test_debit_and_credit_columns():
    text = plain(
        "03/01/2026,Cafe,4.50,", "03/02/2026,Pay,,100.00", header="Date,Description,Debit,Credit"
    )
    assert [line.amount for line in read(text).lines] == [Decimal("4.50"), Decimal("-100.00")]


@pytest.mark.parametrize(
    ("written", "amount"),
    [
        ('"1,234.50"', "1234.50"),
        ("-$5.00", "-5.00"),
        ("(5.00)", "-5.00"),
        ('"1.234,50"', "1234.50"),
        ("+3", "3.00"),
        (".5", "0.50"),
    ],
)
def test_ways_to_write_money(written, amount):
    assert -read(plain(f"2026-03-01,X,{written}")).lines[0].amount == Decimal(amount)


@pytest.mark.parametrize("bad", ["NaN", "Infinity", "1e9", "--5", "", "12.345", "9" * 40, "=1+1"])
def test_other_amounts_are_left_out_and_counted(bad):
    statement = read(plain("2026-03-01,Good,1.00", f"2026-03-01,Bad,{bad}"))
    assert len(statement.lines) == 1
    assert statement.left_out == {UNREADABLE: 1}


def test_impossible_dates_are_left_out():
    rows = ["03/01/2026,Good,1", "03/01/2099,Future,1", "02/30/2026,Never,1"]
    statement = read(plain(*rows))
    assert [line.name for line in statement.lines] == ["Good"]


def test_day_first_dates_are_recognized_from_the_whole_file():
    first, second = read(plain("03/02/2026,A,1", "25/02/2026,B,1")).lines
    assert (first.date, second.date) == (dt.date(2026, 2, 3), dt.date(2026, 2, 25))


def test_dates_that_fit_both_ways():
    rows = plain("01/03/2026,A,1", "02/03/2026,B,1", "05/03/2026,C,1")
    # On March 5, the third one can't be May 3.
    early = read_statement(rows, dt.date(2026, 3, 5))
    assert [line.date.day for line in early.lines] == [1, 2, 5]
    assert (early.day_first, early.dates_unclear) == (True, True)
    # The choice decides, whatever is likely.
    american = read_statement(rows, dt.date(2026, 6, 1), day_first=False)
    assert [line.date.month for line in american.lines] == [1, 2, 5]
    assert read_statement(rows, dt.date(2026, 6, 1)).day_first is False


def test_a_row_with_totals_does_not_decide_about_the_dates():
    rows = plain("01/03/2026,A,1", "02/03/2026,B,1", "Total,,2")
    assert read(rows).dates_unclear is True
    statement = read(rows, day_first=True)
    assert [line.date.month for line in statement.lines] == [3, 3]
    assert statement.left_out == {UNREADABLE: 1}


def test_a_choice_that_leaves_nothing_to_add_is_not_followed():
    statement = read(plain("04/03/2026,A,1"), day_first=False)  # April 3 is still to come.
    assert (statement.day_first, statement.lines[0].date) == (True, dt.date(2026, 3, 4))


def test_dates_that_are_the_same_both_ways_say_nothing():
    statement = read(plain("03/03/2026,A,1"))
    assert (statement.day_first, statement.dates_unclear) == (None, False)


def test_dates_that_fit_one_way_ignore_the_choice():
    statement = read(plain("03/20/2026,A,1", "03/02/2026,B,1"), day_first=True)
    assert [line.date.day for line in statement.lines] == [20, 2]
    assert (statement.day_first, statement.dates_unclear) == (False, False)
    assert read(plain("2026-03-01,A,1")).day_first is None


def test_two_equal_purchases_on_one_day_are_both_kept():
    text = plain("2026-03-01,Cafe,-4.50", "2026-03-01,Cafe,-4.50")
    keys = [line.key for line in read(text).lines]
    assert len(set(keys)) == 2
    # The next file has the same day again, and gives the same keys.
    assert [line.key for line in read(text).lines] == keys


def test_names_are_cleaned():
    line = read(plain(f"2026-03-01,Ca\u202efe\t bar{'x' * 500},-1")).lines[0]
    assert line.name.startswith("Ca fe bar")
    assert len(line.name) == 200


@pytest.mark.parametrize("text", ["", "\0\1\2", "a,b,c\n1,2,3", "<html></html>", "Date,Amount\n"])
def test_other_files_are_refused(text):
    with pytest.raises(StatementError):
        read(text)
