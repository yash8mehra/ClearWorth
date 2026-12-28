"""What is remembered about an account's files, and what its balance includes"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None

COLUMNS = {
    "balance_includes": sa.Date(),
    "files_flipped": sa.Boolean(),
    "files_day_first": sa.Boolean(),
}


def upgrade() -> None:
    for name, kind in COLUMNS.items():
        op.add_column("accounts", sa.Column(name, kind))


def downgrade() -> None:
    for name in COLUMNS:
        op.drop_column("accounts", name)
