"""What each bank category means for a budget. The names are Plaid's:
https://plaid.com/documents/transactions-personal-finance-category-taxonomy.csv"""

import uuid

from sqlalchemy import ColumnElement, Select, and_, case, func, or_, select, union_all

from app.models import Account, Match, Transaction

# Money moving between accounts, cash withdrawals and borrowed money. Counting these would
# count the same dollar twice, or call a loan income.
NOT_COUNTED = {"TRANSFER_IN", "TRANSFER_OUT", "LOAN_DISBURSEMENTS", "TRANSFER"}
# The purchases on the card were already counted, so paying it off isn't more spending.
CARD_PAYMENT = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"
# Cash and paper checks paid into a bank. Plaid files these under transfers, but they are
# usually new money, such as a paycheck.
DEPOSIT = "TRANSFER_IN_DEPOSIT"

# Loan and investment accounts show the other side of money that already left a bank account.
# Counting a loan payment arriving there would cancel the payment itself.
COUNTED_ACCOUNTS = ["depository", "credit"]

# The kinds of bank account that people put money aside in.
SAVINGS_ACCOUNTS = ["savings", "money market", "cd"]

UNCATEGORIZED = "UNCATEGORIZED"

SPENDING_CATEGORIES = [
    "BANK_FEES",
    "ENTERTAINMENT",
    "FOOD_AND_DRINK",
    "GENERAL_MERCHANDISE",
    "GENERAL_SERVICES",
    "GOVERNMENT_AND_NON_PROFIT",
    "HOME_IMPROVEMENT",
    "LOAN_PAYMENTS",
    "MEDICAL",
    "PERSONAL_CARE",
    "RENT_AND_UTILITIES",
    "TRANSPORTATION",
    "TRAVEL",
    UNCATEGORIZED,
]


# What a user can move a transaction to. TRANSFER is ours, for money that shouldn't count.
OWN_CATEGORIES = [*SPENDING_CATEGORIES, "INCOME", "TRANSFER"]


def _category() -> ColumnElement[str | None]:
    return func.coalesce(Transaction.own_category, Transaction.category)


def _detail() -> ColumnElement[str | None]:
    """The bank's finer category, which says nothing once the user has picked another one."""
    return case((Transaction.own_category.is_(None), Transaction.category_detail))


def category_name() -> ColumnElement[str]:
    known = case((_category() == "OTHER", None), else_=_category())
    return func.coalesce(known, UNCATEGORIZED)


def matched() -> Select[tuple[uuid.UUID]]:
    """Transactions that are the other side, or a second copy, of one in another account."""
    settled = Match.status.in_(["sure", "confirmed"])
    found = union_all(
        select(Match.first_id.label("id")).where(settled),
        select(Match.second_id).where(settled, Match.kind == "transfer"),
    ).subquery()
    return select(found.c.id)


def paid_elsewhere() -> ColumnElement[bool]:
    """Whether the money came straight from a card or bank, so this account's balance never
    moved."""
    copied = select(Match.second_id).where(
        Match.status.in_(["sure", "confirmed"]), Match.kind == "duplicate"
    )
    return or_(Transaction.paid_from.is_not(None), Transaction.id.in_(copied))


def kind() -> ColumnElement[str]:
    """SQL that sorts a transaction into income, spending or not_counted.

    A refund stays in its own category as negative spending, so it cancels the purchase
    instead of looking like income.
    """
    other_side = select(Account.id).where(Account.type.not_in(COUNTED_ACCOUNTS))
    return case(
        (Transaction.account_id.in_(other_side), "not_counted"),
        (Transaction.id.in_(matched()), "not_counted"),
        (_detail() == DEPOSIT, "income"),
        (
            or_(
                _category().in_(NOT_COUNTED),
                _detail() == CARD_PAYMENT,
            ),
            "not_counted",
        ),
        (
            or_(
                _category() == "INCOME",
                and_(category_name() == UNCATEGORIZED, Transaction.amount < 0),
            ),
            "income",
        ),
        else_="spending",
    )
