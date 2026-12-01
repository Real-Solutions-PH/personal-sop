"""Beta feedback and the day-7 product-market-fit survey.

``feedback``: one report from the in-app "Send feedback" sheet (kind, text,
optional screenshot media, app version and build, platform and OS, the
screen it was sent from, triage status). ``pmf_survey``: one row per person
for the Sean Ellis question (answer, "what would you use instead",
dismissals). Both carry the sync-version trigger and the tenant row-level
security policy every owned table has.

Revision ID: 945574f35192
Revises: 7d7952582143
Create Date: 2026-12-01

"""

import sqlalchemy as sa
import sqlmodel.sql.sqltypes
from alembic import op

revision = "945574f35192"
down_revision = "7d7952582143"
branch_labels = None
depends_on = None

TABLES = ("feedback", "pmf_survey")


def _owned_columns() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("version", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    ]


def _owned_keys() -> list[sa.Constraint]:
    return [
        sa.ForeignKeyConstraint(["owner_id"], ["user.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenant.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    ]


def upgrade() -> None:
    op.create_table(
        "feedback",
        *_owned_columns(),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column(
            "text", sqlmodel.sql.sqltypes.AutoString(length=4000), nullable=False
        ),
        sa.Column("screenshot_id", sa.Uuid(), nullable=True),
        sa.Column(
            "app_version", sqlmodel.sql.sqltypes.AutoString(length=32), nullable=False
        ),
        sa.Column(
            "build_number", sqlmodel.sql.sqltypes.AutoString(length=32), nullable=True
        ),
        sa.Column("platform", sa.String(length=8), nullable=False),
        sa.Column(
            "os_version", sqlmodel.sql.sqltypes.AutoString(length=32), nullable=True
        ),
        sa.Column("route", sqlmodel.sql.sqltypes.AutoString(length=200), nullable=True),
        sa.Column("status", sa.String(length=8), server_default="new", nullable=False),
        sa.CheckConstraint("kind IN ('bug', 'idea', 'other')", name="ck_feedback_kind"),
        sa.CheckConstraint(
            "platform IN ('ios', 'android', 'web')", name="ck_feedback_platform"
        ),
        sa.CheckConstraint(
            "status IN ('new', 'ticketed', 'wont_do')", name="ck_feedback_status"
        ),
        sa.CheckConstraint(
            "char_length(text) BETWEEN 1 AND 4000", name="ck_feedback_text"
        ),
        sa.ForeignKeyConstraint(
            ["screenshot_id"], ["media_object.id"], ondelete="SET NULL"
        ),
        *_owned_keys(),
    )
    op.create_index(op.f("ix_feedback_status"), "feedback", ["status"])

    op.create_table(
        "pmf_survey",
        *_owned_columns(),
        sa.Column("answer", sa.String(length=8), nullable=True),
        sa.Column(
            "alternative", sqlmodel.sql.sqltypes.AutoString(length=1000), nullable=True
        ),
        sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("dismissals", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_dismissed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "answer IS NULL OR answer IN ('very', 'somewhat', 'not')",
            name="ck_pmf_survey_answer",
        ),
        sa.CheckConstraint(
            "(answer IS NULL) = (answered_at IS NULL)", name="ck_pmf_survey_answered"
        ),
        sa.CheckConstraint("dismissals >= 0", name="ck_pmf_survey_dismissals"),
        sa.UniqueConstraint("owner_id", name="uq_pmf_survey_owner"),
        *_owned_keys(),
    )

    for table in TABLES:
        for column in ("deleted_at", "owner_id", "tenant_id", "version"):
            op.create_index(op.f(f"ix_{table}_{column}"), table, [column])
        op.create_index(f"ix_{table}_owner_version", table, ["owner_id", "version"])
        op.execute(
            f"CREATE TRIGGER {table}_sync_version BEFORE INSERT OR UPDATE"
            f" ON {table} FOR EACH ROW EXECUTE FUNCTION set_sync_version()"
        )
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY {table}_tenant_isolation ON {table}
                USING (tenant_id = app_tenant_id())
                WITH CHECK (tenant_id = app_tenant_id())
            """
        )


def downgrade() -> None:
    op.drop_table("pmf_survey")
    op.drop_table("feedback")
