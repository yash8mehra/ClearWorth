"""Categories the user has corrected"""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "category_rules",
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("merchant", sa.String(), primary_key=True),
        sa.Column("category", sa.String(), nullable=False),
    )
    op.add_column("transactions", sa.Column("own_category", sa.String()))
    # The same protection as the other tables with financial data. See 0001.
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON category_rules TO clearworth_app")
    op.execute("ALTER TABLE category_rules ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY own_rows ON category_rules TO clearworth_app
        USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    """)


def downgrade() -> None:
    op.drop_column("transactions", "own_category")
    op.drop_table("category_rules")
