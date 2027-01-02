"""Keep an explicit Send now ahead of normal queued questions."""

import sqlalchemy as sa
from alembic import op

revision = "59de8a1df507"
down_revision = "7fc6b9032e15"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "companion_ask",
        sa.Column("prioritized_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("companion_ask", "prioritized_at")
