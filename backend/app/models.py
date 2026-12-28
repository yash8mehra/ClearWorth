import datetime as dt
import uuid
from decimal import Decimal

from sqlalchemy import (
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    LargeBinary,
    Numeric,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# Demo accounts end with this. Nobody can sign up with such an address.
DEMO_DOMAIN = "@demo.invalid"


class Base(DeclarativeBase):
    type_annotation_map = {
        dt.datetime: DateTime(timezone=True),
        Decimal: Numeric(14, 2),
    }


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str]
    created_at: Mapped[dt.datetime] = mapped_column(server_default=func.now())


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    token_hash: Mapped[bytes] = mapped_column(LargeBinary, primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    expires_at: Mapped[dt.datetime]


class BankConnection(Base):
    __tablename__ = "bank_connections"
    __table_args__ = (UniqueConstraint("id", "user_id"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    provider: Mapped[str]
    provider_item_id: Mapped[str] = mapped_column(unique=True)
    access_token_encrypted: Mapped[bytes]
    institution_name: Mapped[str]
    # syncing, ok, needs_reconnect or error
    status: Mapped[str] = mapped_column(default="syncing")
    sync_cursor: Mapped[str | None]
    last_synced_at: Mapped[dt.datetime | None]
    created_at: Mapped[dt.datetime] = mapped_column(server_default=func.now())


class Account(Base):
    __tablename__ = "accounts"
    # Foreign keys include user_id, so a row can never hang off another user's parent row.
    __table_args__ = (
        UniqueConstraint("id", "user_id"),
        ForeignKeyConstraint(
            ["connection_id", "user_id"],
            ["bank_connections.id", "bank_connections.user_id"],
            ondelete="CASCADE",
        ),
        Index("ix_accounts_connection_id", "connection_id"),
        Index("ix_accounts_user_id", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID]
    connection_id: Mapped[uuid.UUID]
    provider_account_id: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    mask: Mapped[str | None]
    type: Mapped[str]
    subtype: Mapped[str | None]
    current_balance: Mapped[Decimal | None]
    available_balance: Mapped[Decimal | None]
    currency: Mapped[str | None]


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "user_id"], ["accounts.id", "accounts.user_id"], ondelete="CASCADE"
        ),
        Index("ix_transactions_user_id_date_id", "user_id", "date", "id"),
        Index("ix_transactions_account_id", "account_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID]
    account_id: Mapped[uuid.UUID]
    provider_transaction_id: Mapped[str] = mapped_column(unique=True)
    date: Mapped[dt.date]
    name: Mapped[str]
    merchant_name: Mapped[str | None]
    # Plaid's convention: positive is money out, negative is money in.
    amount: Mapped[Decimal]
    currency: Mapped[str | None]
    category: Mapped[str | None]
    category_detail: Mapped[str | None]
    # The user's correction. It wins over the bank's category, and syncs never touch it.
    own_category: Mapped[str | None]
    pending: Mapped[bool]


class CategoryRule(Base):
    """A corrected category for every transaction from one merchant, past and future."""

    __tablename__ = "category_rules"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    merchant: Mapped[str] = mapped_column(primary_key=True)
    category: Mapped[str]


class Budget(Base):
    __tablename__ = "budgets"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    category: Mapped[str] = mapped_column(primary_key=True)
    monthly_limit: Mapped[Decimal]


class Goal(Base):
    __tablename__ = "goals"
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "user_id"],
            ["accounts.id", "accounts.user_id"],
            ondelete="SET NULL (account_id)",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str]
    target: Mapped[Decimal]
    # Typed in by the user. With an account, that account's balance is used instead.
    saved: Mapped[Decimal]
    # One goal for each account, so the same dollar never counts twice.
    account_id: Mapped[uuid.UUID | None] = mapped_column(unique=True)
    currency: Mapped[str | None]
    target_date: Mapped[dt.date | None]
    created_at: Mapped[dt.datetime] = mapped_column(server_default=func.now())


class Scenario(Base):
    """A what-if: changes someone is thinking about. Nothing else reads these."""

    __tablename__ = "scenarios"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str]
    # Checked by routes/what_if.py, which also describes what is in it.
    changes: Mapped[list[dict]] = mapped_column(JSONB)
    created_at: Mapped[dt.datetime] = mapped_column(server_default=func.now())


class PlanAssumptions(Base):
    """What every scenario starts from. An amount left at null follows the bank data."""

    __tablename__ = "plan_assumptions"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    balance: Mapped[Decimal | None]
    income: Mapped[Decimal | None]
    spending: Mapped[Decimal | None]
    other: Mapped[Decimal | None]
    # Yearly, in percent.
    savings_rate: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    income_growth: Mapped[Decimal] = mapped_column(Numeric(6, 3))
    spending_growth: Mapped[Decimal] = mapped_column(Numeric(6, 3))
