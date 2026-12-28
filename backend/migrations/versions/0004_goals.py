"""Saving goals"""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "goals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("target", sa.Numeric(14, 2), nullable=False),
        sa.Column("saved", sa.Numeric(14, 2), nullable=False),
        # One goal for each account, so the same dollar never counts twice.
        sa.Column("account_id", sa.Uuid(), unique=True),
        sa.Column("currency", sa.String()),
        sa.Column("target_date", sa.Date()),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        # Disconnecting a bank deletes its accounts, but never the goals that followed them.
        sa.ForeignKeyConstraint(
            ["account_id", "user_id"],
            ["accounts.id", "accounts.user_id"],
            ondelete="SET NULL (account_id)",
        ),
    )
    # The same protection as the other tables with financial data. See 0001.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON goals TO clearworth_app")
    op.execute("ALTER TABLE goals ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY own_rows ON goals TO clearworth_app
        USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    """)


def downgrade() -> None:
    op.drop_table("goals")
