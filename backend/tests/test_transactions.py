from sqlalchemy import func, select

from app.db import system_session
from app.models import Account, Transaction


def test_demo_bank_connects_and_shows_transactions(signed_up, connect_bank):
    client = signed_up("ana@example.com")
    connect_bank(client)
    body = client.get("/api/connections").json()
    assert body["provider"] == "demo"
    assert body["connections"][0]["status"] == "ok"
    assert {a["name"] for a in body["connections"][0]["accounts"]} == {
        "Everyday Checking",
        "Rewards Card",
    }
    assert client.get("/api/transactions").json()["transactions"]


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
