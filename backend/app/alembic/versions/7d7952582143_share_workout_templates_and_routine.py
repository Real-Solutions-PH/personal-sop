"""share workout templates and the weekly routine

Revision ID: 7d7952582143
Revises: d4742446dec4
Create Date: 2026-11-29 10:00:00.000000

- ``fitness_share``: a template or weekly routine handed to someone else,
  who gets a copy on accept. ``recipient_id`` set: sent straight to that
  person (accepted or declined once). ``recipient_id`` NULL: what the
  sharer's invite links (``invite.object_id``) point at. Sync-version
  trigger and the tenant row-level security policy every owned table has.
- ``workout_template.shared_from``: on a shared copy, the sharer's name
  when it was accepted ("from Mia").

The way down drops both (the copies themselves stay, as ordinary templates).
"""

import sqlalchemy as sa
import sqlmodel
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "7d7952582143"
down_revision = "d4742446dec4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workout_template",
        sa.Column(
            "shared_from", sqlmodel.sql.sqltypes.AutoString(length=80), nullable=True
        ),
    )
    op.create_table(
        "fitness_share",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("version", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("template_id", sa.Uuid(), nullable=True),
        sa.Column("week", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("recipient_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(length=9), nullable=False),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "kind IN ('template', 'routine')", name="ck_fitness_share_kind"
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'accepted', 'declined')",
            name="ck_fitness_share_status",
        ),
        sa.CheckConstraint(
            "(kind = 'template') = (template_id IS NOT NULL)",
            name="ck_fitness_share_template",
        ),
        sa.CheckConstraint(
            "(kind = 'routine') = (week IS NOT NULL)", name="ck_fitness_share_week"
        ),
        sa.CheckConstraint(
            "recipient_id IS NULL OR recipient_id <> owner_id",
            name="ck_fitness_share_not_self",
        ),
        sa.ForeignKeyConstraint(["owner_id"], ["user.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenant.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["recipient_id"], ["user.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["template_id"], ["workout_template.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    for col in ("deleted_at", "owner_id", "tenant_id", "version"):
        op.create_index(
            op.f(f"ix_fitness_share_{col}"), "fitness_share", [col], unique=False
        )
    op.create_index(
        "ix_fitness_share_owner_version",
        "fitness_share",
        ["owner_id", "version"],
        unique=False,
    )
    op.create_index(
        "ix_fitness_share_recipient", "fitness_share", ["recipient_id"], unique=False
    )
    op.execute(
        "CREATE TRIGGER fitness_share_sync_version BEFORE INSERT OR UPDATE"
        " ON fitness_share FOR EACH ROW EXECUTE FUNCTION set_sync_version()"
    )
    op.execute("ALTER TABLE fitness_share ENABLE ROW LEVEL SECURITY")
    op.execute(
        """
        CREATE POLICY fitness_share_tenant_isolation ON fitness_share
            USING (tenant_id = app_tenant_id())
            WITH CHECK (tenant_id = app_tenant_id())
        """
    )


def downgrade() -> None:
    op.drop_table("fitness_share")
    op.drop_column("workout_template", "shared_from")
