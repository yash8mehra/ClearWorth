"""Links sent by email, and which addresses are verified"""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing accounts stay at null, and work as before.
    op.add_column("users", sa.Column("email_verified_at", sa.DateTime(timezone=True)))
    # Like users and auth_sessions, this has no grant for the role that user requests run as.
    op.create_table(
        "email_links",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("email", sa.String(), nullable=False, index=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), index=True),
        sa.Column("password_hash", sa.String()),
        sa.Column("token_hash", sa.LargeBinary(), unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('signup', 'verify', 'reset')", name="email_links_kind_check"),
    )


def downgrade() -> None:
    op.drop_table("email_links")
    op.drop_column("users", "email_verified_at")
