"""Checks what is sent to Plaid and how its replies are read, without calling Plaid."""

import json
import traceback
import uuid
from decimal import Decimal

import httpx
import pytest
from plaid.core.parse_error import ParsingError

from app.bank import BankError, PlaidProvider, _plaid_errors
from app.config import Settings

SYNC_REPLY = {
    "transactions_update_status": "HISTORICAL_UPDATE_COMPLETE",
    "accounts": [
        {
            "account_id": "acc",
            "balances": {"available": 100.1, "current": 110, "iso_currency_code": "USD"},
            "mask": "0000",
            "name": "Plaid Checking",
            "type": "depository",
            "subtype": "checking",
        }
    ],
    "added": [
        {
            "transaction_id": "t1",
            "account_id": "acc",
            "amount": 72.1,
            "iso_currency_code": "USD",
            "date": "2026-01-02",
            "name": "PURCHASE WM SUPERCENTER #1700",
            "merchant_name": "Walmart",
            "personal_finance_category": {
                "primary": "GENERAL_MERCHANDISE",
                "detailed": "GENERAL_MERCHANDISE_SUPERSTORES",
            },
            "pending": False,
            "pending_transaction_id": "p1",
        }
    ],
    "modified": [],
    "removed": [{"transaction_id": "t0", "account_id": "acc"}],
    "next_cursor": "c1",
    "has_more": False,
    "request_id": "r",
}


def plaid(status: int, reply: dict) -> tuple[PlaidProvider, list[httpx.Request]]:
    requests = []

    def handle(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(status, json=reply)

    return PlaidProvider(httpx.Client(transport=httpx.MockTransport(handle))), requests


def test_reads_a_sync_page():
    provider, requests = plaid(200, SYNC_REPLY)
    page = provider.sync_page("access-token", None)

    assert requests[0].url == "https://production.plaid.com/transactions/sync"
    sent = json.loads(requests[0].content)
    assert sent["access_token"] == "access-token"
    assert "cursor" not in sent

    assert (page.next_cursor, page.has_more, page.history_complete) == ("c1", False, True)
    assert page.accounts[0].current_balance == Decimal("110.00")
    assert page.upserts[0].amount == Decimal("72.10")
    assert page.upserts[0].merchant_name == "Walmart"
    assert page.upserts[0].category == "GENERAL_MERCHANDISE"
    assert page.upserts[0].pending_id == "p1"
    assert page.removed_ids == ["t0"]


def test_asks_for_a_transactions_link_token():
    provider, requests = plaid(
        200, {"link_token": "link-1", "expiration": "2026-01-02T00:00:00Z", "request_id": "r"}
    )
    user_id = uuid.uuid4()
    assert provider.create_link_token(user_id) == "link-1"
    sent = json.loads(requests[0].content)
    assert sent["products"] == ["transactions"]
    assert sent["user"] == {"client_user_id": str(user_id)}


def test_signing_in_again_repairs_the_same_connection():
    provider, requests = plaid(
        200, {"link_token": "link-2", "expiration": "2026-01-02T00:00:00Z", "request_id": "r"}
    )
    assert provider.create_link_token(uuid.uuid4(), "access-token") == "link-2"
    sent = json.loads(requests[0].content)
    assert sent["access_token"] == "access-token"
    assert not {"products", "transactions"} & sent.keys()


def test_an_unreadable_reply_keeps_its_transactions_out_of_the_error():
    with pytest.raises(BankError) as caught, _plaid_errors():
        raise ParsingError(status_code=200, body=SYNC_REPLY)
    assert str(caught.value) == "UNREADABLE_REPLY"
    shown = "".join(traceback.format_exception(caught.value))
    assert "WM SUPERCENTER" not in shown


def test_the_sandbox_client_id_alone_connects_nothing(monkeypatch):
    monkeypatch.delenv("PLAID_PRODUCTION_SECRET")
    monkeypatch.setenv("PLAID_SECRET", "sandbox-secret")
    assert not Settings().can_connect_banks
    monkeypatch.delenv("PLAID_CLIENT_ID")
    monkeypatch.setenv("PLAID_PRODUCTION_SECRET", "secret")
    with pytest.raises(ValueError, match="PLAID_CLIENT_ID"):
        Settings()


def test_errors_carry_plaids_code_and_nothing_else():
    provider, _ = plaid(
        400,
        {
            "error_type": "ITEM_ERROR",
            "error_code": "ITEM_LOGIN_REQUIRED",
            "error_message": "the login details of this item have changed",
        },
    )
    with pytest.raises(BankError) as caught:
        provider.sync_page("access-token", "c1")
    assert str(caught.value) == "ITEM_LOGIN_REQUIRED"
    assert not caught.value.retryable
