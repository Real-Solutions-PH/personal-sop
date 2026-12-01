"""beta waitlist and interview submissions

The marketing site's waitlist (double opt-in, then approval and invite) and
its interview answers. Neither is tenant-scoped: both are written before any
account exists, like funnel_event.

Revision ID: 116fd000d2b1
Revises: 945574f35192
Create Date: 2026-12-01 18:12:36.899268

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision = '116fd000d2b1'
down_revision = '945574f35192'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('interview_submission',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('kit', sa.String(length=16), nullable=False),
    sa.Column('persona', sa.String(length=1), nullable=False),
    sa.Column('tag', sa.String(length=64), nullable=True),
    sa.Column('relation', sa.String(length=16), nullable=False),
    sa.Column('screener', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('answers', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('close', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('email', sa.String(length=320), nullable=True),
    sa.Column('submitted_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('received_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("persona IN ('A', 'B', 'C', 'D', 'E')", name='ck_interview_submission_persona'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_interview_submission_email'), 'interview_submission', ['email'], unique=False)
    op.create_table('waitlist_entry',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('email', sa.String(length=320), nullable=False),
    sa.Column('platform', sa.String(length=8), nullable=False),
    sa.Column('src', sa.String(length=64), nullable=True),
    sa.Column('browser_version', sa.Boolean(), nullable=False),
    sa.Column('marketing_consent', sa.Boolean(), nullable=False),
    sa.Column('marketing_consent_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('status', sa.String(length=10), nullable=False),
    sa.Column('confirm_token_hash', sa.String(length=64), nullable=True),
    sa.Column('confirm_sent_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('confirmed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('approved_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('invited_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('joined_at', sa.DateTime(timezone=True), nullable=True),
    sa.CheckConstraint("platform IN ('ios', 'android', 'browser')", name='ck_waitlist_entry_platform'),
    sa.CheckConstraint("status IN ('waiting', 'confirmed', 'approved', 'invited', 'joined')", name='ck_waitlist_entry_status'),
    sa.CheckConstraint('email = lower(email)', name='ck_waitlist_entry_email_lower'),
    sa.CheckConstraint('marketing_consent = (marketing_consent_at IS NOT NULL)', name='ck_waitlist_entry_consent_at'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('confirm_token_hash', name='uq_waitlist_entry_confirm_token_hash'),
    sa.UniqueConstraint('email', name='uq_waitlist_entry_email')
    )
    op.create_index(op.f('ix_waitlist_entry_src'), 'waitlist_entry', ['src'], unique=False)
    op.create_index(op.f('ix_waitlist_entry_status'), 'waitlist_entry', ['status'], unique=False)


def downgrade():
    op.drop_index(op.f('ix_waitlist_entry_status'), table_name='waitlist_entry')
    op.drop_index(op.f('ix_waitlist_entry_src'), table_name='waitlist_entry')
    op.drop_table('waitlist_entry')
    op.drop_index(op.f('ix_interview_submission_email'), table_name='interview_submission')
    op.drop_table('interview_submission')
