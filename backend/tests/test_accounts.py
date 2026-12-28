"""Three accounts from three providers, added and filled the way a person would do it."""

import datetime as dt
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.db import system_session, user_session
from app.matching import rematch
from app.models import Account, Base, Match, Transaction
from tests.conftest import PASSWORD
from tests.statements import BOFA, CASH_APP, PAYPAL

EMAIL = "ana@example.com"


@pytest.fixture(autouse=True)
def today(monkeypatch):
    date = dt.date(2026, 3, 28)
    monkeypatch.setattr("app.routes.reports.server_today", lambda: date)
    return date


@pytest.fixture
def ana(signed_up):
    return signed_up(EMAIL)


def add(client, institution, name=None, purpose="personal", kind="checking", balance=None) -> str:
    body = {
        "institution": institution,
        "name": name or institution,
        "purpose": purpose,
        "kind": kind,
        "balance": balance,
    }
    response = client.post("/api/accounts", json=body)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def send(client, account_id, text, **extra) -> dict:
    response = client.post(f"/api/accounts/{account_id}/import", json={"text": text} | extra)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def three(ana) -> dict[str, str]:
    accounts = {
        "bofa": add(ana, "Bank of America", "Everyday"),
        "paypal": add(ana, "PayPal", "Studio", purpose="business", kind="wallet"),
        "cash": add(ana, "Cash App", kind="wallet"),
    }
    for name, text in (("bofa", BOFA), ("paypal", PAYPAL), ("cash", CASH_APP)):
        send(ana, accounts[name], text)
    return accounts


def march(client, **scope) -> dict:
    body = client.get("/api/reports/summary", params=scope).json()
    return next(month for month in body["months"] if month["month"] == "2026-03-01")


def totals(client, **scope) -> tuple[str, str]:
    month = march(client, **scope)
    return month["income"], month["spending"]


def questions(client) -> list[dict]:
    return client.get("/api/matches").json()["matches"]


def answer_supplies(client, same=True) -> None:
    (question,) = questions(client)
    response = client.put(f"/api/matches/{question['id']}", json={"same": same})
    assert response.status_code == 204


def listed(client, **filters) -> list[dict]:
    return client.get("/api/transactions", params={"limit": 100} | filters).json()["transactions"]


def own_accounts(client) -> dict[str, dict]:
    accounts = client.get("/api/connections").json()["own_accounts"]
    return {account["id"]: account for account in accounts}


def test_combined_totals_match_the_ones_worked_out_by_hand(ana, three):
    # The supplies count twice until the question about them is answered.
    assert totals(ana) == ("3200.00", "1469.02")
    answer_supplies(ana)
    assert totals(ana) == ("3200.00", "1444.02")
    month = march(ana)
    assert month["not_counted_in"] == "461.99"  # 300.00 + 150.00 + 11.99
    assert month["not_counted_out"] == "531.99"  # 300.00 + 150.00 + 11.99 + 45.00 + 25.00
    assert questions(ana) == []


def test_totals_per_account_and_purpose(ana, three):
    answer_supplies(ana)
    assert totals(ana, account_id=three["bofa"]) == ("2400.00", "1316.40")
    assert totals(ana, account_id=three["paypal"]) == ("720.00", "107.62")
    assert totals(ana, account_id=three["cash"]) == ("80.00", "20.00")
    assert totals(ana, purpose="personal") == ("2480.00", "1336.40")
    assert totals(ana, purpose="business") == ("720.00", "107.62")


def test_every_total_is_the_sum_of_its_accounts_and_of_its_transactions(ana, three):
    for scope in (
        {},
        {"purpose": "personal"},
        {"purpose": "business"},
        {"account_id": three["cash"]},
    ):
        month = march(ana, **scope)
        for name in ("income", "spending", "not_counted_in", "not_counted_out"):
            parts = sum(Decimal(part[name]) for part in month["accounts"])
            assert parts == Decimal(month[name])
        for name, sign in (("income", -1), ("spending", 1)):
            page = ana.get("/api/transactions", params={"limit": 100, "kind": name} | scope).json()
            rows = page["transactions"]
            assert sign * sum(Decimal(row["amount"]) for row in rows) == Decimal(month[name])
            (sums,) = page["sums"]
            net = Decimal(sums["money_out"]) - Decimal(sums["money_in"])
            assert (sums["count"], sign * net) == (len(rows), Decimal(month[name]))


def test_finds_the_transfers_and_the_duplicates(ana, three):
    found = {}
    for row in listed(ana):
        if match := row["match"]:
            key = row["account_name"], row["date"]
            found[key] = match["kind"], match["status"], match["account_name"], row["kind"]
    out = "not_counted"
    assert found == {
        ("Everyday", "2026-03-10"): ("transfer", "sure", "Studio", out),
        ("Studio", "2026-03-09"): ("transfer", "sure", "Everyday", out),
        ("Everyday", "2026-03-12"): ("transfer", "sure", "Studio", out),
        ("Studio", "2026-03-11"): ("transfer", "sure", "Everyday", out),
        ("Everyday", "2026-03-16"): ("transfer", "sure", "Cash App", out),
        ("Cash App", "2026-03-14"): ("transfer", "sure", "Everyday", out),
        ("Everyday", "2026-03-18"): ("duplicate", "sure", "Studio", out),
        ("Studio", "2026-03-17"): ("duplicate", "sure", "Everyday", "spending"),
        ("Everyday", "2026-03-23"): ("duplicate", "unsure", "Studio", "spending"),
        ("Studio", "2026-03-21"): ("duplicate", "unsure", "Everyday", "spending"),
    }


def test_an_answer_can_be_changed_and_survives_new_files(ana, three):
    answer_supplies(ana, same=False)
    assert questions(ana) == []
    assert totals(ana) == ("3200.00", "1469.02")
    send(ana, three["bofa"], BOFA)
    assert questions(ana) == []

    row = next(row for row in listed(ana) if row["date"] == "2026-03-23")
    assert row["match"]["status"] == "rejected"
    assert ana.put(f"/api/matches/{row['match']['id']}", json={"same": True}).status_code == 204
    assert totals(ana) == ("3200.00", "1444.02")
    send(ana, three["paypal"], PAYPAL)
    assert totals(ana) == ("3200.00", "1444.02")


def test_a_wrong_transfer_can_be_undone(ana, three):
    row = next(row for row in listed(ana) if row["date"] == "2026-03-12")
    assert ana.put(f"/api/matches/{row['match']['id']}", json={"same": False}).status_code == 204
    # The bank's line is ordinary money in again. PayPal itself still calls its side a transfer.
    assert totals(ana)[0] == "3500.00"


def test_a_matched_line_takes_no_category_until_it_is_undone(ana, three):
    row = next(row for row in listed(ana) if row["date"] == "2026-03-18")
    url = f"/api/transactions/{row['id']}/category"
    body = {"category": "TRAVEL", "whole_merchant": False}
    assert ana.put(url, json=body).status_code == 409
    ana.put(f"/api/matches/{row['match']['id']}", json={"same": False})
    assert ana.put(url, json=body).status_code == 200
    assert totals(ana)[1] == "1514.02"  # 1,469.02 + 45.00


@pytest.mark.parametrize("whole_merchant", [False, True])
def test_a_new_category_does_not_count_a_purchase_twice(ana, three, whole_merchant):
    row = next(row for row in listed(ana) if row["name"] == "Canva")
    body = {"category": "ENTERTAINMENT", "whole_merchant": whole_merchant}
    assert ana.put(f"/api/transactions/{row['id']}/category", json=body).status_code == 200
    assert totals(ana) == ("3200.00", "1469.02")
    assert len(questions(ana)) == 1


@pytest.mark.parametrize("whole_merchant", [False, True])
def test_a_purchase_that_should_not_count_is_not_counted_at_the_bank(ana, three, whole_merchant):
    row = next(row for row in listed(ana) if row["name"] == "Canva")
    body = {"category": "TRANSFER", "whole_merchant": whole_merchant}
    assert ana.put(f"/api/transactions/{row['id']}/category", json=body).status_code == 200
    assert totals(ana) == ("3200.00", "1424.02")  # 1,469.02 - 45.00


def test_paying_a_loan_is_spending_when_the_loan_is_here_too(ana, add_transactions):
    add_transactions(EMAIL, ("2026-03-02", "WELLS FARGO HOME MTG", "1500.00", "LOAN_PAYMENTS"))
    add_transactions(EMAIL, ("2026-03-02", "PAYMENT RECEIVED TEST BANK", "-1500", "TRANSFER_IN"))
    with system_session() as db:
        received = db.scalar(select(Transaction).where(Transaction.amount < 0))
        db.get(Account, received.account_id).type = "loan"
        user_id = received.user_id
    with user_session(user_id) as db:
        rematch(db, user_id)
    assert totals(ana) == ("0.00", "1500.00")
    assert ana.get("/api/matches").json()["matches"] == []


def test_a_bank_that_is_connected_after_its_file_is_pointed_out(ana, add_transactions):
    bofa = add(ana, "Bank of America", "Everyday")
    send(ana, bofa, BOFA)
    assert ana.get("/api/matches").json()["same_accounts"] == []
    # The connection has older days too, and names of its own.
    rows = [(row["date"], f"Bank's {row['name']}", row["amount"], None) for row in listed(ana)]
    older = [(f"2026-01-{day:02}", "Older", f"{day}.00", None) for day in range(1, 29)]
    add_transactions(EMAIL, *older, *rows)
    (pair,) = ana.get("/api/matches").json()["same_accounts"]
    assert set(pair.values()) == {"Everyday", "Checking"}


def test_the_order_of_the_files_does_not_matter(ana):
    paypal = add(ana, "PayPal", kind="wallet")
    cash = add(ana, "Cash App", kind="wallet")
    bofa = add(ana, "Bank of America")
    for account, text in ((cash, CASH_APP), (paypal, PAYPAL), (bofa, BOFA)):
        send(ana, account, text)
    answer_supplies(ana)
    assert totals(ana) == ("3200.00", "1444.02")


def test_the_same_file_twice_adds_nothing(ana, three):
    before = listed(ana)
    result = send(ana, three["bofa"], BOFA)
    assert (result["added"], result["already_here"]) == (0, 9)
    assert listed(ana) == before


def test_a_preview_says_what_will_happen_and_saves_nothing(ana):
    bofa = add(ana, "Bank of America")
    send(ana, bofa, BOFA)
    paypal = add(ana, "PayPal", kind="wallet")
    preview = send(ana, paypal, PAYPAL, preview=True)
    assert own_accounts(ana)[paypal]["transactions"] == 0
    assert own_accounts(ana)[paypal]["current_balance"] is None
    assert preview == send(ana, paypal, PAYPAL)
    assert preview["institution"] == "PayPal"
    assert preview["added"] == 9  # 7 that went through, and 2 fees
    assert preview["left_out"] == [{"reason": "declined, cancelled or failed", "count": 1}]
    assert (preview["transfers"], preview["duplicates"], preview["to_check"]) == (2, 1, 1)


def test_balances_come_from_the_files(ana, three):
    accounts = own_accounts(ana)
    found = {name: accounts[three[name]] for name in three}
    assert found["bofa"]["current_balance"] == "3451.61"
    assert found["paypal"]["current_balance"] == "394.37"
    assert found["paypal"]["balance_date"] == "2026-03-24"
    # Cash App's file has no balance, so it stays unknown until someone fills it in.
    assert found["cash"]["current_balance"] is None
    body = ana.get("/api/reports/balances").json()
    (left_out,) = body["left_out"]
    assert (left_out["account_id"], left_out["reason"]) == (three["cash"], "unknown")


def test_balance_history_agrees_with_the_files(ana, three):
    """PayPal's own balance didn't move for what the bank paid."""
    answer_supplies(ana)
    body = ana.get("/api/reports/balances", params={"account_id": three["paypal"]}).json()
    days = {point["date"]: point["cash"] for point in body["points"]}
    assert days["2026-03-12"] == "182.05"
    assert days["2026-03-22"] == "182.05"
    assert days["2026-03-24"] == "394.37"


def test_a_typed_balance_moves_along_with_new_transactions(ana, today):
    cash = add(ana, "Cash App", kind="wallet", balance="200.00")
    later = CASH_APP.replace("2026-03-10", "2026-03-29")
    send(ana, cash, later)
    account = own_accounts(ana)[cash]
    assert (account["current_balance"], account["balance_date"]) == ("180.00", "2026-03-29")


def cash_app(*rows: str) -> str:
    return "\n".join([CASH_APP.splitlines()[0], *rows])


def sent(number: str, day: str, amount: str, status: str = "PAYMENT SENT") -> str:
    amounts = f"-${amount},$0,-${amount}"
    return f"{number},{day} 12:00:00 EST,Sent P2P,USD,{amounts},,,,{status},,R,Your Cash"


def test_a_typed_balance_counts_every_later_transaction_once(ana):
    cash = add(ana, "Cash App", kind="wallet", balance="200.00")

    def balance_after(*rows: str) -> str:
        send(ana, cash, cash_app(*rows))
        return own_accounts(ana)[cash]["current_balance"]

    first, second = sent("a", "2026-03-29", "20.00"), sent("b", "2026-03-29", "50.00")
    assert balance_after(first) == "180.00"
    # Later on the same day.
    assert balance_after(first, second) == "130.00"
    pending = sent("c", "2026-03-29", "5.00", "PENDING")
    assert balance_after(first, second, pending) == "130.00"
    assert balance_after(first, second, sent("c", "2026-03-29", "5.00")) == "125.00"
    assert balance_after(first, second) == "125.00"


PAYPAL_HEADER = PAYPAL.lstrip("\ufeff").splitlines()[0]


def paypal(number, day, status="Completed", amount="-5.00", currency="USD", balance="") -> str:
    return (
        f'"{day}","10:00:00","PST","Shop","Express Checkout Payment","{status}","{currency}",'
        f'"{amount}","0.00","{amount}","{number}","{balance}","Debit"'
    )


def test_a_pending_payment_that_is_cancelled_goes_away(ana):
    account = add(ana, "PayPal", kind="wallet")
    done = paypal("A1", "03/02/2026")
    waiting = paypal("A2", "03/02/2026", "Pending", "-200.00")
    send(ana, account, "\n".join([PAYPAL_HEADER, done, waiting]))
    assert totals(ana) == ("0.00", "205.00")
    result = send(
        ana, account, "\n".join([PAYPAL_HEADER, done, waiting.replace("Pending", "Canceled")])
    )
    assert (result["added"], result["removed"]) == (0, 1)
    assert totals(ana) == ("0.00", "5.00")


def test_a_balance_stays_in_the_accounts_currency(ana):
    account = add(ana, "PayPal", kind="wallet")
    send(ana, account, "\n".join([PAYPAL_HEADER, paypal("U1", "03/01/2026", balance="880.00")]))
    euros = [
        paypal(f"E{day}", f"03/1{day}/2026", currency="EUR", balance=f"{60 - day}.00")
        for day in range(1, 4)
    ]
    dollars = paypal("U2", "03/15/2026", balance="875.00")
    send(ana, account, "\n".join([PAYPAL_HEADER, *euros, dollars]))
    saved = own_accounts(ana)[account]
    assert (saved["current_balance"], saved["currency"]) == ("875.00", "USD")


CARD = "Date,Description,Amount\n2026-03-01,Cafe,40\n2026-03-02,Books,60\n"


def test_a_file_can_correct_what_an_earlier_one_got_wrong(ana):
    card = add(ana, "Some Card", kind="credit card")
    send(ana, card, CARD)
    assert totals(ana) == ("100.00", "0.00")
    result = send(ana, card, CARD, flip=True)
    assert (result["added"], result["already_here"], result["changed"]) == (0, 2, 2)
    assert totals(ana) == ("0.00", "100.00")
    assert send(ana, card, CARD)["changed"] == 0


def test_the_way_a_bank_writes_its_files_is_remembered(ana):
    card = add(ana, "Some Card", kind="credit card")
    # Only trying it out in a preview isn't a choice.
    send(ana, card, CARD, flip=True, preview=True)
    assert send(ana, card, CARD, preview=True)["flipped"] is False
    send(ana, card, CARD, flip=True)
    result = send(ana, card, CARD + "2026-03-20,Shoes,30\n")
    assert (result["flipped"], result["added"], result["changed"]) == (True, 1, 0)
    assert totals(ana) == ("0.00", "130.00")


def test_day_first_dates_are_remembered(ana):
    account = add(ana, "Some Bank")
    text = "Date,Description,Amount\n{},Tea,-1\n"
    send(ana, account, text.format("25/02/2026"))
    result = send(ana, account, text.format("02/03/2026"))
    assert (result["first_date"], result["dates_unclear"]) == ("2026-03-02", True)
    result = send(ana, account, text.format("02/03/2026"), day_first=False, preview=True)
    assert result["first_date"] == "2026-02-03"
    # These don't show which way it is, so they don't change what is known.
    for date in ("03/03/2026", "2026-03-04"):
        assert send(ana, account, text.format(date))["day_first"] is None
    assert send(ana, account, text.format("05/03/2026"))["first_date"] == "2026-03-05"


def test_a_bill_that_an_app_takes_from_checking_comes_out_of_it(ana):
    months = [("10", "2025"), ("11", "2025"), ("12", "2025"), ("01", "2026"), ("02", "2026")]
    months.append(("03", "2026"))
    bank = ["Date,Description,Amount,Running Bal."] + [
        f'{month}/12/{year},"PAYPAL DES:INST XFER ID:CANVA CO ID:P","-45.00","{900 - 45 * n}"'
        for n, (month, year) in enumerate(months)
    ]
    app = [PAYPAL_HEADER] + [
        paypal(f"C{n}", f"{month}/11/{year}", amount="-45.00").replace("Shop", "Canva")
        for n, (month, year) in enumerate(months)
    ]
    send(ana, add(ana, "Bank of America"), "\n".join(bank))
    before = ana.get("/api/reports/upcoming").json()
    send(ana, add(ana, "PayPal", kind="wallet"), "\n".join(app))
    after = ana.get("/api/reports/upcoming").json()
    assert [bill["from_checking"] for bill in after["bills"]] == [True]
    assert before["left_until_payday"] == after["left_until_payday"] == "630.00"


def test_removing_an_account_makes_its_other_sides_count_again(ana, three):
    answer_supplies(ana)
    assert ana.delete(f"/api/accounts/{three['paypal']}").status_code == 204
    # 2,400.00 + 80.00 + the 300.00 whose other side is gone, and the three PayPal purchases.
    assert totals(ana) == ("2780.00", "1418.39")
    assert len(own_accounts(ana)) == 2


def test_money_from_an_app_without_its_other_side_is_a_question(ana):
    bofa = add(ana, "Bank of America")
    add(ana, "PayPal", kind="wallet")
    send(ana, bofa, BOFA)
    (group,) = ana.get("/api/matches").json()["unpaired"]
    assert (group["other_name"], group["total"], len(group["ids"])) == ("PayPal", "300.00", 1)
    assert totals(ana)[0] == "2850.00"
    body = {"ids": group["ids"], "transfer": True}
    assert ana.put("/api/matches/unpaired", json=body).status_code == 204
    assert totals(ana)[0] == "2550.00"
    assert ana.get("/api/matches").json()["unpaired"] == []


def test_two_accounts_with_the_same_transactions_are_pointed_out(ana):
    send(ana, add(ana, "Bank of America", "First"), BOFA)
    assert send(ana, add(ana, "Bank of America", "Second"), BOFA)["same_as"] == "First"


def test_an_app_that_is_added_twice_is_pointed_out(ana):
    send(ana, add(ana, "PayPal", "First", kind="wallet"), PAYPAL)
    assert send(ana, add(ana, "PayPal", "Second", kind="wallet"), PAYPAL)["same_as"] == "First"
    (pair,) = ana.get("/api/matches").json()["same_accounts"]
    assert set(pair.values()) == {"First", "Second"}


def test_edit_and_remove(ana):
    account = add(ana, "Bank of America", "Old name", balance="10.00")
    body = {"name": "New name", "purpose": "business", "balance": None}
    assert ana.put(f"/api/accounts/{account}", json=body).status_code == 204
    saved = own_accounts(ana)[account]
    assert (saved["name"], saved["purpose"]) == ("New name", "business")
    assert saved["current_balance"] is None
    assert ana.delete(f"/api/accounts/{account}").status_code == 204
    assert ana.delete(f"/api/accounts/{account}").status_code == 404
    assert own_accounts(ana) == {}


def test_a_bank_account_keeps_its_new_name_and_purpose_after_a_sync(ana, connect_bank, run_worker):
    connection = connect_bank(ana)

    def first() -> dict:
        return ana.get("/api/connections").json()["connections"][0]["accounts"][0]

    account = first()
    assert account["purpose"] == "personal"
    url = f"/api/accounts/{account['id']}"
    assert ana.put(url, json={"name": "Aa mine", "purpose": "business"}).status_code == 204
    ana.post(f"/api/connections/{connection}/sync")
    run_worker()
    assert (first()["name"], first()["purpose"]) == ("Aa mine", "business")
    assert ana.delete(url).status_code == 409
    assert ana.post(f"{url}/import", json={"text": BOFA}).status_code == 409


def test_a_file_for_another_provider_is_refused(ana):
    response = ana.post(
        f"/api/accounts/{add(ana, 'Cash App', kind='wallet')}/import", json={"text": PAYPAL}
    )
    assert response.status_code == 422
    assert "PayPal file" in response.json()["detail"]


def test_what_cannot_be_read_is_explained(ana):
    account = add(ana, "Bank of America")
    for text in ("", "hello", "Date,Description,Amount\n", "Date,Description,Amount\nx,y,z\n"):
        response = ana.post(f"/api/accounts/{account}/import", json={"text": text})
        assert response.status_code == 422, text
        assert isinstance(response.json()["detail"], str)


def test_nobody_reaches_someone_elses_accounts_or_matches(ana, three, signed_up):
    bo = signed_up("bo@example.com")
    (question,) = questions(ana)
    account = f"/api/accounts/{three['bofa']}"
    body = {"name": "Mine", "purpose": "business"}
    assert bo.put(account, json=body).status_code == 404
    assert bo.delete(account).status_code == 404
    assert bo.post(f"{account}/import", json={"text": BOFA}).status_code == 404
    assert bo.put(f"/api/matches/{question['id']}", json={"same": True}).status_code == 404
    assert bo.get("/api/matches").json() == {
        "matches": [],
        "unpaired": [],
        "same_accounts": [],
    }
    assert (
        bo.get("/api/reports/summary", params={"account_id": three["bofa"]}).json()["months"] == []
    )
    row = next(row for row in listed(ana) if row["date"] == "2026-03-12")
    bo.put("/api/matches/unpaired", json={"ids": [row["id"]], "transfer": True})
    assert questions(ana) == [question]
    assert totals(ana) == ("3200.00", "1469.02")


def test_deleting_the_user_takes_added_accounts_along(ana, three):
    assert ana.post("/api/account/delete", json={"password": PASSWORD}).status_code == 204
    with system_session() as db:
        for table in Base.metadata.sorted_tables:
            if "user_id" in table.columns:
                assert db.execute(table.select()).all() == [], table.name
        assert db.query(Match).count() == 0
