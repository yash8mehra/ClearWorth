"""Find transactions in different accounts that are one and the same movement of money.

Two things would otherwise be counted wrongly:

- A transfer. $300 leaves PayPal and arrives at the bank a day later. It is neither spending nor
  income.
- A duplicate. A $50 purchase through PayPal that the bank paid shows up in both. Counting it once
  is enough, so PayPal's line counts, because it names the shop.

The same amount within a few days is only a coincidence until something else backs it up: a
provider that calls the line a transfer, or a line that names the other account. With enough of
that a match is sure and is used right away. With some, the user is asked, and until they answer
both lines count.
"""

import datetime as dt
import re
import uuid
from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from itertools import combinations

from sqlalchemy import and_, delete, func, insert, or_, select
from sqlalchemy.orm import Session

from app.categories import CARD_PAYMENT, DEPOSIT, UNCATEGORIZED, kind
from app.models import Account, BankConnection, CategoryRule, Match, Transaction

# Bank transfers take 1 to 3 working days, and a long weekend can come on top.
MOST_DAYS_APART = 5
# Two lines from one shop are only suspicious when they are this close.
SAME_SHOP_DAYS = 1
# A file full of one amount would otherwise compare every line with every other.
MOST_NEARBY = 50
# A bank's own file and its connection list the same days. This many of the same amounts on the
# same days in another account is no coincidence.
SAME_ACCOUNT_ROWS = 8
SAME_ACCOUNT_SHARE = 0.6

# Not between the user's accounts, although the bank files them under transfers.
_CASH = {DEPOSIT, "TRANSFER_OUT_WITHDRAWAL"}
_OPEN = {None, "OTHER", UNCATEGORIZED}

_OTHER_NAMES = {
    "bank of america": ["bofa", "bkofamerica", "bk of america"],
    "paypal": ["pay pal"],
    "cash app": ["cashapp", "square cash"],
}
_PAYMENT_APPS = {"paypal", "cash app", "venmo", "zelle"}
# Words that say nothing about which shop it is.
_COMMON = {"paypal", "cash", "payment", "store", "shop", "online", "limited", "company", "from"}


@dataclass(frozen=True)
class Place:
    """An account, and the words that other banks would use for it."""

    id: uuid.UUID
    terms: tuple[str, ...]
    payment_app: bool


@dataclass(frozen=True)
class Item:
    id: uuid.UUID
    account_id: uuid.UUID
    date: dt.date
    # Positive is money out.
    amount: Decimal
    currency: str | None
    name: str
    merchant: str
    category: str | None = None
    detail: str | None = None
    # The user gave this one transaction its category, so nothing changes it without asking.
    chosen: bool = False
    paid_from: str | None = None
    # Whether it is income or spending when it isn't matched with anything.
    counts: bool = True


@dataclass(frozen=True)
class Found:
    kind: str
    sure: bool
    first: Item
    second: Item


@dataclass(frozen=True)
class Unpaired:
    """Lines that name another of the user's accounts, without their other side."""

    account_id: uuid.UUID
    other_id: uuid.UUID
    merchant: str
    items: list[Item]


def _words(text: str) -> str:
    """Padded with spaces, so that looking for " ally " doesn't find "totally"."""
    return f" {' '.join(re.findall(r'[a-z0-9]+', text.casefold()))} "


def place(account_id: uuid.UUID, institution: str, mask: str | None, subtype: str | None) -> Place:
    name = _words(institution).strip()
    terms = [name, *_OTHER_NAMES.get(name, [])] if len(name) >= 4 else []
    if mask and len(mask) >= 4:
        terms.append(_words(mask).strip())
    return Place(
        account_id,
        tuple(f" {term} " for term in terms),
        payment_app=name in _PAYMENT_APPS or subtype in ("paypal", "cash management", "wallet"),
    )


def _names(item: Item, other: Place) -> bool:
    text = _words(f"{item.name} {item.merchant}")
    return any(term in text for term in other.terms)


def _is_transfer(item: Item) -> bool:
    if item.detail == CARD_PAYMENT:
        return True
    return (item.category or "").startswith("TRANSFER") and item.detail not in _CASH


def _same_shop(a: Item, b: Item) -> bool:
    """Banks cut names short, so the first letters are enough."""
    seen = _words(b.name + " " + b.merchant).split()
    return any(
        other.startswith(word[:5])
        for word in _words(a.merchant).split()
        if len(word) >= 4 and word not in _COMMON
        for other in seen
    )


# The higher, the better the evidence. Up to UNSURE, the user is asked.
UNSURE, BOTH_SAY, SAYS_AND_NAMES = 1, 2, 3


def _transfer(out: Item, back: Item, places: Mapping[uuid.UUID, Place]) -> int:
    says = [_is_transfer(out), _is_transfer(back)]
    names = [
        _names(out, places[back.account_id]),
        _names(back, places[out.account_id]),
    ]
    for item, said, named in zip((out, back), says, names, strict=True):
        # The bank knows what this is, and it isn't a transfer.
        if not said and not named and item.category not in _OPEN:
            return 0
    if (says[0] and names[1]) or (says[1] and names[0]) or all(names):
        return SAYS_AND_NAMES
    if all(says):
        return BOTH_SAY
    return UNSURE if any(says) or any(names) else 0


def _duplicate(bank: Item, app: Item, places: Mapping[uuid.UUID, Place]) -> int:
    """`bank` is the line that would be left out, and `app` the one from the payment app."""
    if not places[app.account_id].payment_app:
        return 0
    # Ours, for a purchase that the user doesn't want to count. The bank's line for it is still
    # the same purchase. The app's own transfers are something else.
    if _is_transfer(app) and app.category != "TRANSFER":
        return 0
    if not _names(bank, places[app.account_id]):
        return 0
    return SAYS_AND_NAMES if app.paid_from or _same_shop(app, bank) else UNSURE


def _apart(a: Item, b: Item) -> int:
    return abs((a.date - b.date).days)


def find_matches(
    items: Iterable[Item],
    places: Mapping[uuid.UUID, Place],
    rejected: Collection[tuple[uuid.UUID, uuid.UUID]] = (),
    separate: Collection[tuple] = (),
) -> list[Found]:
    """Pairs that belong together. No transaction is in more than one.

    `rejected` pairs were kept apart by the user. `separate` are the shops, from `shop_key`, that
    they said charge two of their accounts.
    """
    by_amount: defaultdict[tuple, list[Item]] = defaultdict(list)
    for item in items:
        by_amount[item.currency, abs(item.amount)].append(item)

    found: list[Found] = []
    for group in by_amount.values():
        if len(group) < 2:
            continue
        group.sort(key=lambda item: (item.date, item.id))
        candidates = _transfers(group, places) + _duplicates(group, places, separate)
        found.extend(_settle(candidates, rejected))
    return found


Candidate = tuple[int, str, Item, Item]


def _pairs(group: Sequence[Item]) -> Iterable[tuple[Item, Item]]:
    """Every two items from different accounts that are close enough. `group` is by date."""
    for index, a in enumerate(group):
        for b in group[index + 1 : index + 1 + MOST_NEARBY]:
            if _apart(a, b) > MOST_DAYS_APART:
                break
            if a.account_id != b.account_id:
                yield a, b


def _transfers(group: Sequence[Item], places: Mapping) -> list[Candidate]:
    found = []
    for a, b in _pairs(group):
        if (a.amount > 0) == (b.amount > 0):
            continue
        out, back = (a, b) if a.amount > 0 else (b, a)
        if rank := _transfer(out, back, places):
            found.append((rank, "transfer", out, back))
    return found


def _duplicates(group: Sequence[Item], places: Mapping, separate: Collection) -> list[Candidate]:
    found = []
    for a, b in _pairs(group):
        if a.amount != b.amount:
            continue
        for bank, app in ((a, b), (b, a)):
            if rank := _duplicate(bank, app, places):
                found.append((rank, "duplicate", bank, app))
                break
        else:
            shops = _words(a.merchant), _words(b.merchant)
            if (
                shops[0] == shops[1]
                and shops[0].strip()
                and _apart(a, b) <= SAME_SHOP_DAYS
                and not (_is_transfer(a) or _is_transfer(b))
                and shop_key(a, b) not in separate
            ):
                found.append((UNSURE, "duplicate", max(a, b, key=_id), min(a, b, key=_id)))
    return found


def _id(item: Item) -> uuid.UUID:
    return item.id


def shop_key(a: Item, b: Item) -> tuple:
    """One subscription on two cards is asked about once, not every month."""
    return (*sorted((a.account_id, b.account_id)), _words(a.merchant), a.amount)


def _settle(candidates: list[Candidate], rejected: Collection) -> Iterable[Found]:
    """Take the best pairs first, so that a guess never breaks up a pair with more behind it.
    One that is as good as another could be either."""
    open_pairs = [item for item in candidates if (item[2].id, item[3].id) not in rejected]
    open_pairs.sort(
        key=lambda item: (
            -item[0],
            # What an app took from the bank to pay for something belongs with the bank's line.
            # The purchase then counts by itself.
            item[1] != "transfer",
            _apart(item[2], item[3]),
            item[2].date,
            _id(item[2]),
            _id(item[3]),
        )
    )
    of_line: defaultdict[uuid.UUID, list[Candidate]] = defaultdict(list)
    for item in open_pairs:
        of_line[item[2].id].append(item)
        of_line[item[3].id].append(item)
    used: set[uuid.UUID] = set()
    # Lines of pairs that nobody needs to hear about. They can still be the other kind of pair.
    passed: set[tuple[str, uuid.UUID]] = set()
    for rank, kind_, first, second in open_pairs:
        if first.id in used or second.id in used:
            continue
        if (kind_, first.id) in passed or (kind_, second.id) in passed:
            continue
        rivals = any(
            (other_rank, other_kind) == (rank, kind_)
            and (
                (a.id == first.id and b.account_id != second.account_id and b.id not in used)
                or (b.id == second.id and a.account_id != first.account_id and a.id not in used)
            )
            for other_rank, other_kind, a, b in of_line[first.id] + of_line[second.id]
        )
        # The second line of a duplicate goes on counting, so its category can be anything.
        chosen = first.chosen or (kind_ == "transfer" and second.chosen)
        sure = rank > UNSURE and not rivals and not chosen
        # When neither side counts anyway, the answer would change nothing, so don't ask.
        if sure or first.counts or (kind_ == "transfer" and second.counts):
            used |= {first.id, second.id}
            yield Found(kind_, sure, first, second)
        else:
            passed |= {(kind_, first.id), (kind_, second.id)}


def find_unpaired(
    items: Iterable[Item], places: Mapping[uuid.UUID, Place], paired: Collection[uuid.UUID]
) -> list[Unpaired]:
    """Money that came in from a payment app the user also has here, with no matching line there.

    That happens when the app's file starts later than the bank's. It counts as income until the
    user says it was their own money.
    """
    groups: dict[tuple, list[Item]] = {}
    for item in items:
        if item.amount >= 0 or not item.counts or item.chosen or item.id in paired:
            continue
        if item.category not in _OPEN:
            continue
        for other in places.values():
            if other.payment_app and other.id != item.account_id and _names(item, other):
                key = item.account_id, other.id, item.merchant
                groups.setdefault(key, []).append(item)
                break
    return [Unpaired(*key, found) for key, found in groups.items()]


def shared_lines(
    one: Iterable[tuple[dt.date, Decimal]], other: Iterable[tuple[dt.date, Decimal]]
) -> int:
    """How many lines of `one` are also in `other`, give or take a day."""
    # Counted down, so that one transaction there can't stand for two here.
    rows = Counter(other)
    shared = 0
    for date, amount in one:
        for days in (0, -1, 1):
            day = date + dt.timedelta(days=days)
            if rows[day, amount] > 0:
                rows[day, amount] -= 1
                shared += 1
                break
    return shared


def can_be_same(a: Place, b: Place) -> bool:
    """A bank that pays for what someone buys through an app lists the same amounts as the app."""
    return a.payment_app == b.payment_app


def is_same_account(shared: int, lines: int) -> bool:
    return shared >= SAME_ACCOUNT_ROWS and shared >= lines * SAME_ACCOUNT_SHARE


def find_same_accounts(
    items: Iterable[Item], places: Mapping[uuid.UUID, Place]
) -> list[tuple[uuid.UUID, uuid.UUID]]:
    """Accounts that are here twice, such as one with files whose bank was connected later.

    Only the days that both cover are compared, because a file is often much shorter.
    """
    lines: defaultdict[uuid.UUID, list[tuple[dt.date, Decimal]]] = defaultdict(list)
    for item in items:
        lines[item.account_id].append((item.date, item.amount))
    found = []
    for a, b in combinations(sorted(lines), 2):
        if not can_be_same(places[a], places[b]):
            continue
        start = max(min(lines[a])[0], min(lines[b])[0])
        end = min(max(lines[a])[0], max(lines[b])[0])
        both = [[row for row in lines[side] if start <= row[0] <= end] for side in (a, b)]
        both.sort(key=len)
        if is_same_account(shared_lines(*both), len(both[0])):
            found.append((a, b))
    return found


def load(db: Session, user_id: uuid.UUID) -> tuple[list[Item], dict[uuid.UUID, Place]]:
    """Everything that could be matched. Loans are left out: paying one is spending, and its own
    side of the payment isn't counted anyway."""
    places = {
        row.id: place(row.id, row.institution, row.mask, row.subtype)
        for row in db.execute(
            select(
                Account.id,
                func.coalesce(Account.institution, BankConnection.institution_name).label(
                    "institution"
                ),
                Account.mask,
                Account.subtype,
            )
            .outerjoin(BankConnection, BankConnection.id == Account.connection_id)
            .where(Account.user_id == user_id)
        )
    }
    merchant = func.coalesce(Transaction.merchant_name, Transaction.name)
    rows = db.execute(
        select(
            Transaction.id,
            Transaction.account_id,
            Transaction.date,
            Transaction.amount,
            Transaction.currency,
            Transaction.name,
            merchant.label("merchant"),
            func.coalesce(Transaction.own_category, Transaction.category).label("category"),
            Transaction.category_detail,
            Transaction.own_category,
            Transaction.paid_from,
            kind().label("kind"),
            CategoryRule.category.label("rule"),
        )
        .outerjoin(
            CategoryRule,
            and_(CategoryRule.user_id == Transaction.user_id, CategoryRule.merchant == merchant),
        )
        .join(Account, Account.id == Transaction.account_id)
        .where(Transaction.user_id == user_id, Account.type != "loan")
    )
    items = [
        Item(
            id=row.id,
            account_id=row.account_id,
            date=row.date,
            amount=row.amount,
            currency=row.currency,
            name=row.name,
            merchant=row.merchant,
            category=row.category,
            detail=None if row.own_category else row.category_detail,
            # A rule for a whole merchant says nothing about this one transaction.
            chosen=row.own_category not in (None, "TRANSFER", row.rule),
            paid_from=row.paid_from,
            counts=row.kind != "not_counted",
        )
        for row in rows
    ]
    return items, places


def lock(db: Session, user_id: uuid.UUID) -> None:
    """A sync and an upload can finish together, and both would save the same matches."""
    db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(str(user_id), 0))))


def match_id(first_id: uuid.UUID, second_id: uuid.UUID) -> uuid.UUID:
    """The same each time, so an answer still finds a match that was worked out again."""
    return uuid.uuid5(first_id, str(second_id))


def rematch(db: Session, user_id: uuid.UUID) -> None:
    """Work out the matches again. What the user confirmed or rejected stays."""
    lock(db, user_id)
    db.execute(delete(Match).where(Match.user_id == user_id, Match.status.in_(["sure", "unsure"])))
    items, places = load(db, user_id)
    if len(places) < 2:
        return
    decided = db.scalars(select(Match).where(Match.user_id == user_id)).all()
    by_id = {item.id: item for item in items}
    confirmed = {
        side
        for match in decided
        if match.status == "confirmed"
        for side in (match.first_id, match.second_id)
    }
    rejected = [match for match in decided if match.status == "rejected"]
    found = find_matches(
        (item for item in items if item.id not in confirmed),
        places,
        {(match.first_id, match.second_id) for match in rejected},
        {
            shop_key(by_id[match.first_id], by_id[match.second_id])
            for match in rejected
            if match.kind == "duplicate" and {match.first_id, match.second_id} <= by_id.keys()
        },
    )
    if found:
        db.execute(
            insert(Match),
            [
                {
                    "id": match_id(match.first.id, match.second.id),
                    "user_id": user_id,
                    "kind": match.kind,
                    "status": "sure" if match.sure else "unsure",
                    "first_id": match.first.id,
                    "second_id": match.second.id,
                }
                for match in found
            ],
        )


def drop_other_suggestions(db: Session, user_id: uuid.UUID, match: Match) -> None:
    """Once a pair is settled, neither of its sides can be in another one."""
    sides = [match.first_id, match.second_id]
    db.execute(
        delete(Match).where(
            Match.user_id == user_id,
            Match.id != match.id,
            Match.status.in_(["sure", "unsure"]),
            or_(Match.first_id.in_(sides), Match.second_id.in_(sides)),
        )
    )
