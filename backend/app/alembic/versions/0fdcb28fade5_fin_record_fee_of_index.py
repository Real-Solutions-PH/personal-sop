"""fin_record fee_of index

Fees charged on top of an expense or a transfer are their own records
linking back by ``fee_of``. Deleting, restoring and editing a record now
looks up its fees every time, so the link is indexed.

Revision ID: 0fdcb28fade5
Revises: 116fd000d2b1
Create Date: 2026-12-02 23:04:26.595071

"""

from alembic import op

# revision identifiers, used by Alembic.
revision = "0fdcb28fade5"
down_revision = "116fd000d2b1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        op.f("ix_fin_record_fee_of"), "fin_record", ["fee_of"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_fin_record_fee_of"), table_name="fin_record")
