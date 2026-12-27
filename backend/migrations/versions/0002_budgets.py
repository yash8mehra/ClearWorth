"""Budgets"""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "budgets",
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("category", sa.String(), primary_key=True),
        sa.Column("monthly_limit", sa.Numeric(14, 2), nullable=False),
    )
    # The same protection as the other tables with financial data. See 0001.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON budgets TO clearworth_app")
    op.execute("ALTER TABLE budgets ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY own_rows ON budgets TO clearworth_app
        USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    """)


def downgrade() -> None:
    op.drop_table("budgets")
