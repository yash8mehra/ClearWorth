"""Read the transaction files that people download from a bank or a payment app.

Every provider writes its own columns, signs and dates, so each has its own reader, picked by the
column names in the file. Files come from outside, so nothing in one is trusted: a row that can't
be read is left out and counted, and the text is cleaned before it is saved.

- PayPal: https://developer.paypal.com/reports/activity-download and
  https://developer.paypal.com/api/rest/reference/transaction-event-codes/
- Bank of America and Cash App publish no description. The columns come from open source
  importers: https://github.com/muly/bank-tx and
  https://github.com/ankurdave/beancount_import_sources
"""

import csv
import datetime as dt
import hashlib
import io
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Callable, Hashable
from dataclasses import dataclass, field, replace
from decimal import Decimal

from app.categories import CARD_PAYMENT, DEPOSIT

BANK_OF_AMERICA = "Bank of America"
PAYPAL = "PayPal"
CASH_APP = "Cash App"

MOST_ROWS = 25_000
# How far down the column names can be. Bank of America starts with a summary.
HEADER_WITHIN = 40
LONGEST_NAME = 200
OLDEST = dt.date(1990, 1, 1)
LARGEST = Decimal("1000000000")
ZERO = Decimal("0.00")

FAILED = "declined, cancelled or failed"
HOLD = "only a hold, so no money moved"
NOTHING = "for a zero amount"
UNREADABLE = "couldn't be read"

ATM = "TRANSFER_OUT_WITHDRAWAL"


class StatementError(Exception):
    """The file can't be used. The message says why, in words for the person who sent it."""


@dataclass(frozen=True)
class Line:
    # The same every time this transaction is in a file, and different from every other one.
    key: str
    date: dt.date
    name: str
    merchant: str | None
    # Positive is money out, like everywhere else.
    amount: Decimal
    currency: str
    category: str | None = None
    detail: str | None = None
    pending: bool = False
    paid_from: str | None = None


@dataclass(frozen=True)
class _Balance:
    when: object
    date: dt.date
    # What this row added to the balance.
    change: Decimal
    after: Decimal


@dataclass(frozen=True)
class Statement:
    # Null when the columns are plain ones that any bank could use.
    institution: str | None
    lines: list[Line]
    # Why rows were left out, and how many.
    left_out: Counter[str] = field(default_factory=Counter)
    # The last balance in each currency, if the file says it.
    balances: dict[str, _Balance] = field(default_factory=dict)
    # Keys of transactions that may be saved from an earlier file, and don't count after all.
    gone: frozenset[str] = frozenset()
    # Whether dates were read as day first. Null when the file doesn't show it, because its dates
    # are written in another way or are all like 03/03.
    day_first: bool | None = None
    # Whether every date would also fit the other way around.
    dates_unclear: bool = False

    @property
    def currency(self) -> str:
        """The one that most of its transactions are in."""
        return Counter(line.currency for line in self.lines).most_common(1)[0][0]


@dataclass(frozen=True)
class _Given:
    """What a reader has to know besides the rows."""

    today: dt.date
    # The column names.
    names: list[str]
    flip: bool
    day_first: bool | None
    currency: str


class _Unreadable(Exception):
    pass


Row = dict[str, str]


def read_statement(
    text: str,
    today: dt.date,
    *,
    flip: bool = False,
    day_first: bool | None = None,
    currency: str = "USD",
) -> Statement:
    """`flip` is for banks that write purchases as positive amounts. `day_first` decides about
    dates that fit both ways, and `currency` about amounts that don't say theirs."""
    header, rows = _table(text)
    reader = next((read for read, needed in READERS if needed <= set(header)), None)
    if reader is None:
        raise StatementError(
            "This doesn't look like a transactions file. It needs a row of column names with a "
            "date, a description and an amount."
        )
    statement = reader(
        [dict(zip(header, row, strict=False)) for row in rows],
        _Given(today, header, flip, day_first, currency),
    )
    if not statement.lines:
        raise StatementError("There are no transactions in this file that can be added.")
    return replace(statement, lines=_unique(statement.lines))


def _table(text: str) -> tuple[list[str], list[list[str]]]:
    text = text.removeprefix("\ufeff")
    if "\0" in text:
        raise StatementError("This isn't a CSV file. Download your transactions as CSV instead.")
    start = "\n".join(text.splitlines()[:HEADER_WITHIN])
    delimiter = max(",;\t", key=start.count)
    rows: list[list[str]] = []
    try:
        for row in csv.reader(io.StringIO(text, newline=""), delimiter=delimiter):
            if any(cell.strip() for cell in row):
                rows.append(row)
            if len(rows) > MOST_ROWS + HEADER_WITHIN:
                raise StatementError(
                    f"This file has more than {MOST_ROWS:,} rows. Download a shorter time at once."
                )
    except csv.Error:
        raise StatementError("This file is damaged. Download it again.") from None
    for index, row in enumerate(rows[:HEADER_WITHIN]):
        names = [" ".join(cell.casefold().split()) for cell in row]
        if any(needed <= set(names) for _, needed in READERS):
            return names, rows[index + 1 :]
    return [], []


def _unique(lines: list[Line]) -> list[Line]:
    """Two coffees on one day are two transactions, so the second gets a key of its own. Another
    file with the same day gives them the same two keys."""
    seen: Counter[str] = Counter()
    found = []
    for line in lines:
        seen[line.key] += 1
        count = seen[line.key]
        found.append(line if count == 1 else replace(line, key=f"{line.key}:{count}"))
    return found


def _key(*parts: object) -> str:
    return hashlib.sha256("\n".join(map(str, parts)).encode()).hexdigest()[:32]


def _clean(text: str | None) -> str:
    """One line of plain text, short enough to show."""
    kept = "".join(
        " " if unicodedata.category(character) in ("Cc", "Cf", "Cs") else character
        for character in text or ""
    )
    return " ".join(kept.split())[:LONGEST_NAME]


_PLAIN = re.compile(r"-?(\d{1,3}(,\d{3})+|\d+)?(\.\d{1,2})?")
_COMMA = re.compile(r"-?\d{1,3}(\.\d{3})*,\d{2}|-?\d+,\d{2}")


def _money(text: str | None) -> Decimal:
    """ "1,234.50", "-$5.00", "(5.00)" and "1.234,50" are all in use."""
    value = re.sub(r"[\s$€£+]", "", text or "").replace("\u2212", "-")
    if value.startswith("(") and value.endswith(")"):
        value = f"-{value[1:-1]}"
    # Longer than any real amount.
    if len(value) > 40:
        raise _Unreadable
    if _COMMA.fullmatch(value):
        value = value.replace(".", "").replace(",", ".")
    elif not _PLAIN.fullmatch(value) or not any(map(str.isdigit, value)):
        raise _Unreadable
    amount = Decimal(value.replace(",", ""))
    if abs(amount) >= LARGEST:
        raise _Unreadable
    return amount.quantize(ZERO)


def _optional_money(text: str | None) -> Decimal | None:
    try:
        return _money(text)
    except _Unreadable:
        return None


def _currency(text: str | None) -> str:
    code = (text or "USD").strip().upper()
    if not re.fullmatch(r"[A-Z]{3}", code):
        raise _Unreadable
    return code


DATES = [
    "%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y", "%d/%m/%Y", "%d/%m/%y", "%d.%m.%Y", "%b %d, %Y",
]  # fmt: skip
# The same digits, with the month or the day first.
_EITHER_WAY = [("%m/%d/%Y", "%d/%m/%Y"), ("%m/%d/%y", "%d/%m/%y")]


@dataclass(frozen=True)
class _Dates:
    style: str
    day_first: bool | None = None
    # Both ways fit every date, so somebody has to say which one is right.
    unclear: bool = False


def _date_format(texts: list[str], given: _Given) -> _Dates:
    """The format that fits the most dates, because "03/04/2026" by itself could be either."""
    filled = Counter(text.strip() for text in texts if text.strip())

    def fitting(style: str) -> int:
        return sum(
            count
            for text, count in filled.items()
            if _is_possible(_parsed(text, style), given.today)
        )

    # The first of the ones that are equally good.
    style = max(DATES, key=fitting)
    for month, day in _EITHER_WAY:
        if style not in (month, day):
            continue
        ways = [(_parsed(text, month), _parsed(text, day)) for text in filled]
        # A row that isn't a transaction, such as a total, says nothing about the dates.
        ways = [way for way in ways if way != (None, None)]
        if all(a == b for a, b in ways):
            return _Dates(style)
        if any(None in way for way in ways):
            return _Dates(style, style == day)
        chosen = {True: day, False: month}.get(given.day_first, style)
        # A choice that leaves nothing to add can't be right for this file.
        style = chosen if fitting(chosen) else style
        return _Dates(style, style == day, unclear=True)
    return _Dates(style)


def _parsed(text: str, style: str) -> dt.date | None:
    try:
        return dt.datetime.strptime(text, style).date()
    except ValueError:
        return None


def _is_possible(date: dt.date | None, today: dt.date) -> bool:
    # A day ahead can be right, in another time zone.
    return date is not None and OLDEST <= date <= today + dt.timedelta(days=1)


def _date(text: str, style: str, today: dt.date) -> dt.date:
    date = _parsed(text.strip(), style)
    if not _is_possible(date, today):
        raise _Unreadable
    return date


def _latest(balances: list[_Balance]) -> _Balance | None:
    """Files can start with the newest row or the oldest, so find out which this one does."""
    if not balances:
        return None
    first, last = balances[0], balances[-1]
    if first.when != last.when:
        return last if first.when < last.when else first
    if len(balances) > 1 and balances[1].after - balances[1].change != first.after:
        return first
    return last


def _bank_category(text: str, amount: Decimal) -> tuple[str | None, str | None]:
    """Only what the bank itself spells out. A shop's name says too little to guess from."""
    words = text.casefold()
    if re.search(r"credit card bill payment|payment to crd|payment - thank you", words) or (
        re.search(r"\bba electronic payment\b", words)
    ):
        return "LOAN_PAYMENTS", CARD_PAYMENT
    if re.search(r"\batm\b", words) and not re.search(r"\bfee\b", words):
        return ("TRANSFER_OUT", ATM) if amount > 0 else ("TRANSFER_IN", DEPOSIT)
    if re.search(r"online (banking|scheduled) transfer|\btransfer (to|from) (chk|sav)\b", words):
        return ("TRANSFER_OUT" if amount > 0 else "TRANSFER_IN"), None
    if re.search(
        r"\b(maintenance|overdraft|service|atm|wire|transaction|late|annual)\b.*\bfee\b", words
    ):
        return "BANK_FEES", None
    if amount < 0 and re.search(
        r"des:\s*(payroll|dir ?dep|direct dep|salary)|interest earned", words
    ):
        return "INCOME", None
    return None, None


def _bank_merchant(text: str) -> str:
    """The part of a bank's description that stays the same from one purchase to the next."""
    if found := re.match(r"(Zelle .*?(?:to|from) .+?)(?:\s+(?:for\b|Conf#)|;|$)", text, re.I):
        return found[1].strip()
    if " DES:" in text:
        name, rest = text.split(" DES:", 1)
        shop = re.search(r"\bID:(.+?)\s+(?:INDN|CO ID):", rest)
        # A purchase through PayPal carries the shop's name where others have a number.
        if re.match(r"INST XFER", rest) and shop:
            return f"{name.strip()} {shop[1].strip()}"
        return name.strip()
    name = re.sub(r"^(CHECKCARD|PURCHASE|PMNT SENT)\s+\d{4}\s+", "", text)
    name = re.sub(r"\s+\d\d/\d\d\b.*$", "", name)
    name = re.sub(r"(\s+#?\d{3,})+$", "", name)
    return name.strip() or text


def _bank_line(
    date: dt.date, text: str, amount: Decimal, key: str | None = None, currency: str = "USD"
) -> Line:
    name = _clean(text) or "No description"
    category, detail = _bank_category(name, amount)
    return Line(
        key=key or _key(date, name, amount),
        date=date,
        name=name,
        merchant=_bank_merchant(name),
        amount=amount,
        currency=currency,
        category=category,
        detail=detail,
    )


def _read_bofa(rows: list[Row], given: _Given) -> Statement:
    lines, left_out, balances = [], Counter(), []
    for row in rows:
        # The first row only repeats the opening balance.
        if not row.get("amount", "").strip():
            continue
        try:
            date = _date(row["date"], "%m/%d/%Y", given.today)
            change = _money(row["amount"])
        except (_Unreadable, KeyError):
            left_out[UNREADABLE] += 1
            continue
        after = _optional_money(row.get("running bal."))
        if after is not None:
            balances.append(_Balance(date, date, change, after))
        if change:
            lines.append(_bank_line(date, row.get("description", ""), -change))
        else:
            left_out[NOTHING] += 1
    latest = _latest(balances)
    return Statement(BANK_OF_AMERICA, lines, left_out, {"USD": latest} if latest else {})


def _read_bofa_card(rows: list[Row], given: _Given) -> Statement:
    lines, left_out = [], Counter()
    for row in rows:
        try:
            date = _date(row["posted date"], "%m/%d/%Y", given.today)
            amount = -_money(row["amount"])
        except (_Unreadable, KeyError):
            left_out[UNREADABLE] += 1
            continue
        if not amount:
            left_out[NOTHING] += 1
            continue
        reference = _clean(row.get("reference number"))
        key = _key("ref", reference) if reference else None
        lines.append(_bank_line(date, row.get("payee", ""), amount, key))
    return Statement(BANK_OF_AMERICA, lines, left_out)


_PAYPAL_FAILED = {"denied", "canceled", "cancelled", "expired", "failed", "voided", "removed"}
_PAYPAL_PENDING = {"pending", "uncleared", "held", "on hold", "unclaimed", "processing"}
_PAYPAL_MOVES = re.compile(
    r"withdrawal|sweep|deposit|add funds|funding|conversion|\bhold\b|\brelease\b|\breserve\b"
    r"|bank account|to bank|from bank|intraaccount|cancell?ed transfer|consolidation"
)
_CONVERSION = re.compile(r"currency conversion|conversion (from|to)\b")
_PAYPAL_SHOPPING = re.compile(r"checkout|website|\bweb\b|ebay|auction|preapproved|subscription")


def _paypal_category(kind: str, amount: Decimal) -> tuple[str | None, str | None]:
    words = kind.casefold()
    money_in = amount < 0
    if re.search(r"\bfee\b", words):
        return "BANK_FEES", None
    if re.search(r"\batm\b", words):
        return ("TRANSFER_IN", None) if money_in else ("TRANSFER_OUT", ATM)
    if _PAYPAL_MOVES.search(words):
        return ("TRANSFER_IN" if money_in else "TRANSFER_OUT"), None
    if re.search(r"refund|reversal|chargeback|dispute", words):
        # Money back on a purchase lowers spending. Money given back to a customer lowers income.
        return ("GENERAL_MERCHANDISE" if money_in else "INCOME"), None
    if money_in:
        return "INCOME", None
    return ("GENERAL_MERCHANDISE" if _PAYPAL_SHOPPING.search(words) else None), None


def _keys_of(number: str) -> set[str]:
    """The keys that a transaction and its fee have, or had in an earlier file."""
    key = _key("id", number)
    return {key, _key(key, "fee")} if number else set()


def _fee_line(line: Line, fee: Decimal, name: str) -> Line:
    return replace(
        line,
        key=_key(line.key, "fee"),
        name=f"{name} fee, {line.name}"[:LONGEST_NAME],
        merchant=f"{name} fee",
        amount=fee,
        category="BANK_FEES",
        detail=None,
    )


@dataclass(frozen=True)
class _Paypal:
    """One row that moved money, or will."""

    kind: str
    number: str
    # The transaction that this one belongs to.
    parent: str
    date: dt.date
    time: str
    name: str
    title: str
    gross: Decimal
    net: Decimal
    currency: str
    pending: bool

    @property
    def key(self) -> str:
        if self.number:
            return _key("id", self.number)
        return _key(self.date, self.time, self.kind, self.name, self.gross)


def _legs_of(row: _Paypal, legs: list[_Paypal]) -> tuple[_Paypal, _Paypal] | None:
    """The two rows that turned this payment into another currency. A refund can name the same
    parent as the purchase, and then their conversions are told apart by which way they went."""
    there = [leg for leg in legs if leg.currency == row.currency and leg.net == -row.net]
    home = [leg for leg in legs if leg.currency != row.currency and leg.net * row.net > 0]
    return (there[0], home[0]) if len(there) == len(home) == 1 else None


def _join_conversions(rows: list[_Paypal]) -> tuple[list[_Paypal], frozenset[str]]:
    """Give a payment in another currency the amount that PayPal turned it into.

    PayPal lists the payment in euros, for example, and then one row for the euros and one for
    the dollars of the conversion, which name the payment as their parent. Only the dollars
    fit the bank and the totals, so the payment gets those and the two rows go. A conversion
    that doesn't fit a payment exactly is one that the person made, and stays as it is.
    """
    legs: defaultdict[Hashable, list[_Paypal]] = defaultdict(list)
    for row in rows:
        if _CONVERSION.search(row.kind.casefold()) and not row.pending:
            legs[row.parent or (row.date, row.time)].append(row)
    joined, used = [], set()
    for row in rows:
        moves = (_paypal_category(row.kind, -row.gross)[0] or "").startswith("TRANSFER")
        for name in (row.number, row.parent, (row.date, row.time)):
            pair = _legs_of(row, legs.get(name, [])) if name and row.net and not moves else None
            if pair is None:
                continue
            there, home = pair
            fee = ((row.gross - row.net) * home.net / row.net).quantize(ZERO)
            row = replace(
                row,
                title=", ".join(filter(None, (row.title, f"{abs(row.gross)} {row.currency}"))),
                gross=home.net + fee,
                net=home.net,
                currency=home.currency,
            )
            used |= {there.key, home.key}
            legs[name] = [leg for leg in legs[name] if leg not in pair]
            break
        joined.append(row)
    return [row for row in joined if row.key not in used], frozenset(used)


def _read_paypal(rows: list[Row], given: _Given) -> Statement:
    lines, left_out, moved = [], Counter(), []
    gone: set[str] = set()
    balances: dict[str, list[_Balance]] = {}
    dates = _date_format([row.get("date", "") for row in rows], given)
    for row in rows:
        kind = _clean(row.get("type"))
        status = row.get("status", "").strip().casefold()
        number = _clean(row.get("transaction id"))
        if status in _PAYPAL_FAILED:
            left_out[FAILED] += 1
            gone |= _keys_of(number)
            continue
        authorized = re.search(r"authorization", kind.casefold()) and "hold" not in kind.casefold()
        if row.get("balance impact", "").strip().casefold() == "memo" or authorized:
            left_out[HOLD] += 1
            continue
        try:
            date = _date(row["date"], dates.style, given.today)
            gross = _money(row["gross"])
            net = _optional_money(row.get("net"))
            currency = _currency(row.get("currency"))
        except (_Unreadable, KeyError):
            left_out[UNREADABLE] += 1
            continue
        pending = status in _PAYPAL_PENDING
        after = _optional_money(row.get("balance"))
        if after is not None and not pending:
            when = (date, row.get("time", "").strip().zfill(8))
            change = gross if net is None else net
            balances.setdefault(currency, []).append(_Balance(when, date, change, after))

        moved.append(
            _Paypal(
                kind=kind,
                number=number,
                parent=_clean(row.get("reference txn id")),
                date=date,
                time=row.get("time", ""),
                name=_clean(row.get("name")),
                title=_clean(row.get("item title")),
                gross=gross,
                net=gross if net is None else net,
                currency=currency,
                pending=pending,
            )
        )

    moved, joined = _join_conversions(moved)
    for row in moved:
        category, detail = _paypal_category(row.kind, -row.gross)
        line = Line(
            key=row.key,
            date=row.date,
            name=(", ".join(filter(None, (row.name, row.title))) or row.kind or PAYPAL)[
                :LONGEST_NAME
            ],
            merchant=row.name or row.kind or None,
            amount=-row.gross,
            currency=row.currency,
            category=category,
            detail=detail,
            pending=row.pending,
        )
        fee = row.gross - row.net
        if not row.gross and not fee:
            left_out[NOTHING] += 1
        if row.gross:
            lines.append(line)
        if fee:
            lines.append(_fee_line(line, fee, PAYPAL))
    latest = {currency: _latest(found) for currency, found in balances.items()}
    return Statement(
        PAYPAL,
        lines,
        left_out,
        latest,
        joined | gone,
        dates.day_first,
        dates.unclear,
    )


_CASH_OWN = {"", "your cash", "cash", "cash balance", "cash app", "cash app balance"}


def _cash_app_category(kind: str, amount: Decimal) -> tuple[str | None, str | None]:
    words = kind.casefold()
    money_in = amount < 0
    if re.search(r"\batm\b", words) and not money_in:
        return "TRANSFER_OUT", ATM
    # Buying bitcoin or stocks swaps money for something else the person still owns.
    if re.search(r"cash ?out|cash ?in\b|add(ed)? cash|bitcoin|stock|savings|\btransfer\b", words):
        return ("TRANSFER_IN" if money_in else "TRANSFER_OUT"), None
    if re.search(r"\bborrow|\bloan", words):
        return ("LOAN_DISBURSEMENTS" if money_in else "LOAN_PAYMENTS"), None
    if re.search(r"refund|reversal", words):
        return ("GENERAL_MERCHANDISE" if money_in else "INCOME"), None
    if money_in:
        return "INCOME", None
    return None, None


def _read_cash_app(rows: list[Row], given: _Given) -> Statement:
    lines, left_out = [], Counter()
    gone: set[str] = set()
    for row in rows:
        kind = _clean(row.get("transaction type"))
        status = row.get("status", "").casefold()
        number = _clean(row.get("transaction id"))
        if re.search(r"fail|cancel|declin|refunded|expired|revers", status):
            left_out[FAILED] += 1
            gone |= _keys_of(number)
            continue
        try:
            # "2026-01-05 13:45:12 EST"
            date = _date(row["date"].strip()[:10], "%Y-%m-%d", given.today)
            change = _money(row["amount"])
            currency = _currency(row.get("currency"))
        except (_Unreadable, KeyError):
            left_out[UNREADABLE] += 1
            continue
        net = _optional_money(row.get("net amount"))
        fee = change - net if net is not None else abs(_optional_money(row.get("fee")) or ZERO)
        category, detail = _cash_app_category(kind, -change)
        person = _clean(row.get("name of sender/receiver"))
        note = _clean(row.get("notes"))
        source = _clean(row.get("account"))
        moves = category in ("TRANSFER_IN", "TRANSFER_OUT")
        line = Line(
            key=_key("id", number) if number else _key(row["date"], kind, person, change),
            date=date,
            name=(f"{person}, {note}" if person and note else person or note or kind or CASH_APP)[
                :LONGEST_NAME
            ],
            # A transfer's note is often only the card it went to.
            merchant=kind if moves else person or note or kind or None,
            amount=-change,
            currency=currency,
            category=category,
            detail=detail,
            pending="pending" in status,
            # For a transfer this column is where the money went, not what paid for it.
            paid_from=source
            if change < 0 and not moves and source.casefold() not in _CASH_OWN
            else None,
        )
        if not change and not fee:
            left_out[NOTHING] += 1
        if change:
            lines.append(line)
        if fee:
            lines.append(_fee_line(line, fee, CASH_APP))
    return Statement(CASH_APP, lines, left_out, gone=frozenset(gone))


_DATE_NAMES = ["date", "transaction date", "posted date", "posting date", "post date"]
_TEXT_NAMES = ["description", "name", "payee", "merchant", "details", "memo"]


_SYMBOLS = {"€": "EUR", "£": "GBP"}


def _symbol(text: str | None) -> str | None:
    return next((code for symbol, code in _SYMBOLS.items() if symbol in (text or "")), None)


def _read_plain(rows: list[Row], given: _Given) -> Statement:
    lines, left_out = [], Counter()
    names = given.names
    date_name = next((name for name in _DATE_NAMES if name in names), "date")
    text_name = next((name for name in _TEXT_NAMES if name in names), "description")
    dates = _date_format([row.get(date_name, "") for row in rows], given)
    for row in rows:
        try:
            date = _date(row.get(date_name, ""), dates.style, given.today)
            symbols = (_symbol(row.get(name)) for name in ("amount", "debit", "credit"))
            # The row's own currency first, then the sign next to its amount.
            currency = _currency(
                row.get("currency", "").strip()
                or next(filter(None, symbols), None)
                or given.currency
            )
            if "amount" in names:
                amount = -_money(row.get("amount"))
            else:
                out, back = _optional_money(row.get("debit")), _optional_money(row.get("credit"))
                if out is None and back is None:
                    raise _Unreadable
                amount = abs(out or ZERO) - abs(back or ZERO)
        except _Unreadable:
            left_out[UNREADABLE] += 1
            continue
        if not amount:
            left_out[NOTHING] += 1
            continue
        text = row.get(text_name, "")
        # The key is about the row as it is written, so the same row with another choice about
        # its sign corrects the transaction instead of adding one.
        key = _bank_line(date, text, amount).key
        line = _bank_line(date, text, -amount if given.flip else amount, key, currency)
        lines.append(replace(line, merchant=line.name))
    return Statement(None, lines, left_out, day_first=dates.day_first, dates_unclear=dates.unclear)


READERS: list[tuple[Callable[[list[Row], _Given], Statement], set[str]]] = [
    (_read_paypal, {"date", "type", "status", "gross", "transaction id"}),
    (_read_cash_app, {"transaction id", "date", "transaction type", "amount"}),
    (_read_bofa, {"date", "description", "amount", "running bal."}),
    (_read_bofa_card, {"posted date", "reference number", "payee", "amount"}),
    *(
        (_read_plain, {date, text, *amounts})
        for date in _DATE_NAMES
        for text in _TEXT_NAMES
        for amounts in (("amount",), ("debit", "credit"))
    ),
]
