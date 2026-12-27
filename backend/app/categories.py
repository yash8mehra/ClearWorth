"""What each bank category means for a budget. The names are Plaid's:
https://plaid.com/documents/transactions-personal-finance-category-taxonomy.csv"""

from sqlalchemy import ColumnElement, and_, case, func, or_

from app.models import Transaction

# Money moving between accounts, cash withdrawals and borrowed money. Counting these would
# count the same dollar twice, or call a loan income.
NOT_COUNTED = {"TRANSFER_IN", "TRANSFER_OUT", "LOAN_DISBURSEMENTS"}
# The purchases on the card were already counted, so paying it off isn't more spending.
CARD_PAYMENT = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"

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


def category_name() -> ColumnElement[str]:
    known = case((Transaction.category == "OTHER", None), else_=Transaction.category)
    return func.coalesce(known, UNCATEGORIZED)


def kind() -> ColumnElement[str]:
    """SQL that sorts a transaction into income, spending or not_counted.

    A refund stays in its own category as negative spending, so it cancels the purchase
    instead of looking like income.
    """
    return case(
        (
            or_(
                Transaction.category.in_(NOT_COUNTED),
                Transaction.category_detail == CARD_PAYMENT,
            ),
            "not_counted",
        ),
        (
            or_(
                Transaction.category == "INCOME",
                and_(category_name() == UNCATEGORIZED, Transaction.amount < 0),
            ),
            "income",
        ),
        else_="spending",
    )
