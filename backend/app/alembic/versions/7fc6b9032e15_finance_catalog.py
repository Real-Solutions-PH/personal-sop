"""Add daily expense and income categories for existing Finance users."""

import sqlalchemy as sa
from alembic import op

from app.shared.finance_categories_v2 import ADDITIONS, missing_categories

revision = "7fc6b9032e15"
down_revision = "63a5965a195f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    owners = conn.execute(
        sa.text(
            "SELECT DISTINCT owner_id, tenant_id FROM category WHERE slug IS NOT NULL"
        )
    )
    for owner_id, tenant_id in owners:
        existing = conn.execute(
            sa.text("""
            SELECT id, name, kind, slug, parent_id, archived, deleted_at
            FROM category WHERE owner_id = :owner AND tenant_id = :tenant
        """),
            {"owner": owner_id, "tenant": tenant_id},
        )
        rows = missing_categories(owner_id, existing, ADDITIONS)
        if rows:
            # The normal version trigger publishes these rows to already-synced phones.
            conn.execute(
                sa.text("""
                INSERT INTO category (id, owner_id, tenant_id, name, kind, slug, icon,
                    discretionary, parent_id, archived, system, created_at, updated_at, version)
                VALUES (:id, :owner, :tenant, :name, :kind, :slug, :icon,
                    :discretionary, :parent_id, false, false, now(), now(), 0)
                ON CONFLICT (id) DO NOTHING
            """),
                [dict(r, owner=owner_id, tenant=tenant_id) for r in rows],
            )


def downgrade() -> None:
    # Users can rename these rows or attach transactions and budgets to them.
    # Previous clients support ordinary category rows. Keep their references intact.
    pass
