"""Users, sessions, bank connections, accounts and transactions"""

import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

PROTECTED_TABLES = ["bank_connections", "accounts", "transactions"]


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("email", sa.String(), nullable=False, unique=True),
        sa.Column("password_hash", sa.String(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_table(
        "auth_sessions",
        sa.Column("token_hash", sa.LargeBinary(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "bank_connections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("provider_item_id", sa.String(), nullable=False, unique=True),
        sa.Column("access_token_encrypted", sa.LargeBinary(), nullable=False),
        sa.Column("institution_name", sa.String(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("sync_cursor", sa.String()),
        sa.Column("last_synced_at", sa.DateTime(timezone=True)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("id", "user_id"),
    )
    op.create_table(
        "accounts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False, index=True),
        sa.Column("connection_id", sa.Uuid(), nullable=False, index=True),
        sa.Column("provider_account_id", sa.String(), nullable=False, unique=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("mask", sa.String()),
        sa.Column("type", sa.String(), nullable=False),
        sa.Column("subtype", sa.String()),
        sa.Column("current_balance", sa.Numeric(14, 2)),
        sa.Column("available_balance", sa.Numeric(14, 2)),
        sa.Column("currency", sa.String()),
        sa.UniqueConstraint("id", "user_id"),
        sa.ForeignKeyConstraint(
            ["connection_id", "user_id"],
            ["bank_connections.id", "bank_connections.user_id"],
            ondelete="CASCADE",
        ),
    )
    op.create_table(
        "transactions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False, index=True),
        sa.Column("provider_transaction_id", sa.String(), nullable=False, unique=True),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("merchant_name", sa.String()),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.Column("currency", sa.String()),
        sa.Column("category", sa.String()),
        sa.Column("category_detail", sa.String()),
        sa.Column("pending", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["account_id", "user_id"], ["accounts.id", "accounts.user_id"], ondelete="CASCADE"
        ),
    )
    op.create_index("ix_transactions_user_id_date_id", "transactions", ["user_id", "date", "id"])

    # The restricted role that user requests run as. Roles belong to the whole database
    # server, so it may already exist.
    op.execute("""
        DO $$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'clearworth_app') THEN
                CREATE ROLE clearworth_app NOLOGIN;
            END IF;
        END $$
    """)
    op.execute("GRANT clearworth_app TO CURRENT_USER")
    op.execute("GRANT USAGE ON SCHEMA public TO clearworth_app")
    for table in PROTECTED_TABLES:
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO clearworth_app")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        # With no user set, the comparison is with NULL and no row matches.
        op.execute(f"""
            CREATE POLICY own_rows ON {table} TO clearworth_app
            USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
        """)


def downgrade() -> None:
    # The role stays, because other databases on the server may use it.
    for table in ["transactions", "accounts", "bank_connections", "auth_sessions", "users"]:
        op.drop_table(table)
