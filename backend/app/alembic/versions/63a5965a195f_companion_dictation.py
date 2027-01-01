"""Keep the dictation flag while a Fern turn is queued."""

import sqlalchemy as sa
from alembic import op

revision = "63a5965a195f"
down_revision = "0fdcb28fade5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "companion_ask",
        sa.Column("dictated", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("companion_ask", "dictated")
