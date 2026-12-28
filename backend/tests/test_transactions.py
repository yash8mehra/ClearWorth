import csv
import datetime as dt
import io
from decimal import Decimal

from pydantic import SecretStr
from sqlalchemy import delete, func, select, update

from app.config import get_settings
from app.db import system_session
from app.models import Account, BankConnection, Transaction

EMAIL = "ana@example.com"


def test_a_bank_connects_and_shows_transactions(signed_up, connect_bank):
    client = signed_up("ana@example.com")
    connect_bank(client)
    body = client.get("/api/connections").json()
    assert body["can_connect"]
    assert body["connections"][0]["status"] == "ok"
    assert {a["name"] for a in body["connections"][0]["accounts"]} == {
        "Everyday Checking",
        "Rainy Day Savings",
        "Rewards Card",
    }
    assert client.get("/api/transactions").json()["transactions"]


def test_no_bank_can_be_connected_without_plaids_keys(signed_up, monkeypatch):
    client = signed_up("ana@example.com")
    monkeypatch.setattr(get_settings(), "plaid_production_secret", SecretStr(""))
    assert not client.get("/api/connections").json()["can_connect"]
    assert client.post("/api/connections/link-token").status_code == 502
    body = {"public_token": "sample", "institution_name": "Sample Bank"}
    assert client.post("/api/connections", json=body).status_code == 502


def test_pages_cover_every_transaction_once_in_order(signed_up, connect_bank):
    client = signed_up("ana@example.com")
    connect_bank(client)
    rows, params = [], {"limit": 40}
    while True:
        body = client.get("/api/transactions", params=params).json()
        rows += body["transactions"]
        if not body["next_id"]:
            break
        params |= {"before_date": body["next_date"], "before_id": body["next_id"]}

    with system_session() as db:
        total = db.scalar(select(func.count(Transaction.id)))
    assert len(rows) == len({row["id"] for row in rows}) == total > 40
    assert rows == sorted(rows, key=lambda row: (row["date"], row["id"]), reverse=True)


def test_search_treats_wildcards_as_plain_text(signed_up, connect_bank):
    client = signed_up("ana@example.com")
    connect_bank(client)
    found = client.get("/api/transactions", params={"search": "copper"}).json()["transactions"]
    assert {row["name"] for row in found} == {"Copper Kettle Coffee"}
    nothing = client.get("/api/transactions", params={"search": "%"}).json()["transactions"]
    assert nothing == []


def test_refresh_adds_no_duplicates(signed_up, connect_bank, run_worker):
    client = signed_up("ana@example.com")
    connection = connect_bank(client)
    before = client.get("/api/transactions", params={"limit": 100}).json()
    assert client.post(f"/api/connections/{connection}/sync").status_code == 202
    run_worker()
    assert client.get("/api/transactions", params={"limit": 100}).json() == before


def test_disconnecting_deletes_the_banks_data(signed_up, connect_bank):
    client = signed_up("ana@example.com")
    connection = connect_bank(client)
    assert client.delete(f"/api/connections/{connection}").status_code == 204
    with system_session() as db:
        assert db.scalar(select(func.count(Account.id))) == 0
        assert db.scalar(select(func.count(Transaction.id))) == 0


def test_a_category_filter_matches_the_dashboard_total(signed_up, connect_bank):
    client = signed_up(EMAIL)
    connect_bank(client)
    month = client.get("/api/reports/summary").json()["months"][-2]
    first = dt.date.fromisoformat(month["month"])
    last = (first + dt.timedelta(days=31)).replace(day=1) - dt.timedelta(days=1)
    for item in month["categories"]:
        params = {"category": item["category"], "first_date": first, "last_date": last}
        rows = client.get("/api/transactions", params=params | {"limit": 100}).json()
        assert sum(Decimal(r["amount"]) for r in rows["transactions"]) == Decimal(item["amount"])


def test_export_has_every_matching_row_and_no_formulas(signed_up, add_transactions):
    client = signed_up(EMAIL)
    add_transactions(
        EMAIL,
        ("2026-03-01", "=cmd()", "10.00", "FOOD_AND_DRINK"),
        ("2026-03-02", "Payroll", "-500.00", "INCOME"),
    )
    response = client.get("/api/transactions/export")
    assert response.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(response.text)))
    assert [(r["Name"], r["Amount"]) for r in rows] == [
        ("Payroll", "500.00"),
        ("'=cmd()", "-10.00"),
    ]
    found = client.get("/api/transactions/export", params={"search": "pay"}).text
    assert len(found.splitlines()) == 2


def first_named(client, name: str) -> dict:
    return client.get("/api/transactions", params={"search": name}).json()["transactions"][0]


def test_a_corrected_category_moves_the_money(signed_up, add_transactions):
    client = signed_up(EMAIL)
    today = dt.datetime.now(dt.UTC).date().isoformat()
    add_transactions(
        EMAIL, (today, "Cinema", "20.00", "TRAVEL"), (today, "Cinema", "5.00", "TRAVEL")
    )
    item = first_named(client, "Cinema")
    path = f"/api/transactions/{item['id']}/category"
    assert client.put(path, json={"category": "ENTERTAINMENT"}).json() == {"changed": 1}
    month = client.get("/api/reports/summary").json()["months"][-1]
    assert {c["category"] for c in month["categories"]} == {"TRAVEL", "ENTERTAINMENT"}

    # Transfers aren't spending, so moving it there takes it out of the total.
    client.put(path, json={"category": "TRANSFER", "whole_merchant": True})
    assert client.get("/api/reports/summary").json()["months"][-1]["spending"] == "0.00"

    client.put(path, json={"category": None, "whole_merchant": True})
    assert first_named(client, "Cinema")["category"] == "TRAVEL"
    assert client.put(path, json={"category": "NONSENSE"}).status_code == 422


def test_a_merchants_category_is_remembered_by_later_syncs(signed_up, connect_bank, run_worker):
    client = signed_up(EMAIL)
    connection = connect_bank(client)
    item = first_named(client, "Copper Kettle")
    path = f"/api/transactions/{item['id']}/category"
    client.put(path, json={"category": "ENTERTAINMENT", "whole_merchant": True})
    # Take a week away and sync it back, as if the bank had just reported it.
    with system_session() as db:
        latest = db.scalar(select(func.max(Transaction.date)))
        cursor = latest - dt.timedelta(days=20)
        db.execute(delete(Transaction).where(Transaction.date > cursor))
        db.execute(update(BankConnection).values(sync_cursor=cursor.isoformat()))
    client.post(f"/api/connections/{connection}/sync")
    run_worker()
    with system_session() as db:
        found = db.scalars(
            select(Transaction).where(
                Transaction.name == "Copper Kettle Coffee", Transaction.date > cursor
            )
        ).all()
    assert found and {row.own_category for row in found} == {"ENTERTAINMENT"}


def test_a_merchants_category_leaves_single_fixes_alone(signed_up, add_transactions):
    client = signed_up(EMAIL)
    days = ("2026-03-03", "2026-03-02", "2026-03-01")
    add_transactions(EMAIL, *[(day, "Cinema", "20.00", "TRAVEL") for day in days])

    def show() -> dict:
        found = client.get("/api/transactions").json()["transactions"]
        return {item["date"]: item for item in found}

    def fix(day: str, category: str | None, whole: bool) -> None:
        path = f"/api/transactions/{show()[day]['id']}/category"
        client.put(path, json={"category": category, "whole_merchant": whole})

    def categories() -> list[str]:
        return [show()[day]["category"] for day in days]

    fix(days[0], "MEDICAL", False)
    fix(days[1], "ENTERTAINMENT", True)
    assert categories() == ["MEDICAL", "ENTERTAINMENT", "ENTERTAINMENT"]
    fix(days[1], "PERSONAL_CARE", True)
    assert categories() == ["MEDICAL", "PERSONAL_CARE", "PERSONAL_CARE"]
    fix(days[1], None, True)
    assert categories() == ["MEDICAL", "TRAVEL", "TRAVEL"]


def test_nobody_can_change_someone_elses_category(signed_up, add_transactions):
    ana, bo = signed_up(EMAIL), signed_up("bo@example.com")
    add_transactions(EMAIL, ("2026-03-01", "Cinema", "20.00", "TRAVEL"))
    add_transactions("bo@example.com", ("2026-03-01", "Cinema", "20.00", "TRAVEL"))
    path = f"/api/transactions/{first_named(ana, 'Cinema')['id']}/category"
    body = {"category": "MEDICAL", "whole_merchant": True}
    assert bo.put(path, json=body).status_code == 404
    assert ana.put(path, json=body).json() == {"changed": 1}
    assert first_named(bo, "Cinema")["category"] == "TRAVEL"
