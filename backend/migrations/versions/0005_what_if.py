"""What-if scenarios and their shared assumptions"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "scenarios",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("name", sa.String(), nullable=False),
        # Always read and written as one list, so the changes don't need a table of their own.
        sa.Column("changes", JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_table(
        "plan_assumptions",
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        # Null follows the bank data.
        sa.Column("balance", sa.Numeric(14, 2)),
        sa.Column("income", sa.Numeric(14, 2)),
        sa.Column("spending", sa.Numeric(14, 2)),
        sa.Column("other", sa.Numeric(14, 2)),
        # Yearly, in percent.
        sa.Column("savings_rate", sa.Numeric(6, 3), nullable=False),
        sa.Column("income_growth", sa.Numeric(6, 3), nullable=False),
        sa.Column("spending_growth", sa.Numeric(6, 3), nullable=False),
    )
    # The same protection as the other tables with financial data. See 0001.
    for table in ("scenarios", "plan_assumptions"):
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO clearworth_app")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"""
            CREATE POLICY own_rows ON {table} TO clearworth_app
            USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
        """)


def downgrade() -> None:
    op.drop_table("plan_assumptions")
    op.drop_table("scenarios")
