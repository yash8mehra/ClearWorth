"""Accounts kept from files, personal and business accounts, and matched transactions"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # An account that isn't connected to a bank is filled from files instead. Without a
    # connection to hang off, it needs its own link to the user, so that it goes with them.
    op.alter_column("accounts", "connection_id", nullable=True)
    op.create_foreign_key(
        "accounts_user_id_fkey", "accounts", "users", ["user_id"], ["id"], ondelete="CASCADE"
    )
    # Everything saved until now came from a personal bank connection.
    op.add_column(
        "accounts",
        sa.Column("purpose", sa.String(), server_default="personal", nullable=False),
    )
    op.create_check_constraint(
        "accounts_purpose_check", "accounts", "purpose IN ('personal', 'business')"
    )
    op.add_column("accounts", sa.Column("own_name", sa.String()))
    op.add_column("accounts", sa.Column("institution", sa.String()))
    op.add_column("accounts", sa.Column("balance_date", sa.Date()))
    op.create_check_constraint(
        "accounts_source_check", "accounts", "(connection_id IS NULL) = (institution IS NOT NULL)"
    )

    op.add_column("transactions", sa.Column("paid_from", sa.String()))
    op.create_unique_constraint("transactions_id_user_id_key", "transactions", ["id", "user_id"])

    op.create_table(
        "matches",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("first_id", sa.Uuid(), nullable=False),
        sa.Column("second_id", sa.Uuid(), nullable=False, index=True),
        sa.UniqueConstraint("first_id", "second_id"),
        sa.CheckConstraint("kind IN ('transfer', 'duplicate')", name="matches_kind_check"),
        sa.CheckConstraint(
            "status IN ('sure', 'unsure', 'confirmed', 'rejected')", name="matches_status_check"
        ),
        *(
            sa.ForeignKeyConstraint(
                [column, "user_id"],
                ["transactions.id", "transactions.user_id"],
                ondelete="CASCADE",
            )
            for column in ("first_id", "second_id")
        ),
    )
    # The same protection as the other tables with financial data. See 0001.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON matches TO clearworth_app")
    op.execute("ALTER TABLE matches ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY own_rows ON matches TO clearworth_app
        USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    """)


def downgrade() -> None:
    op.drop_table("matches")
    op.drop_constraint("transactions_id_user_id_key", "transactions")
    op.drop_column("transactions", "paid_from")
    # Accounts without a connection have no place in the older tables.
    op.execute("DELETE FROM accounts WHERE connection_id IS NULL")
    op.drop_constraint("accounts_source_check", "accounts")
    for column in ("balance_date", "institution", "own_name", "purpose"):
        op.drop_column("accounts", column)
    op.drop_constraint("accounts_user_id_fkey", "accounts")
    op.alter_column("accounts", "connection_id", nullable=False)
