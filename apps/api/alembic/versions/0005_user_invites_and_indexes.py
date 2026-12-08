"""User invites table and missing performance indexes."""

from alembic import op
import sqlalchemy as sa
import app.db

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "user_invites",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("email", sa.String(320), nullable=True),
        sa.Column("created_by", sa.String(36), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("expires_at", app.db.UTCDateTime(), nullable=False),
        sa.Column("accepted_at", app.db.UTCDateTime(), nullable=True),
        sa.Column("accepted_by", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", app.db.UTCDateTime(), nullable=False),
    )
    op.create_index("ix_user_invites_token_hash", "user_invites", ["token_hash"], unique=True)
    op.create_index("ix_user_invites_email", "user_invites", ["email"])
    op.create_index("ix_user_invites_expires_at", "user_invites", ["expires_at"])

    # Performance indexes missing from initial schema
    bind = op.get_bind()
    existing_indexes = {idx["name"] for idx in sa.inspect(bind).get_indexes("ai_jobs")} if not op.get_context().as_sql else set()

    for table, columns, name in [
        ("ai_jobs", ["owner_id", "created_at"], "ix_ai_jobs_owner_created"),
        ("writeup_revisions", ["writeup_id", "version"], "ix_writeup_revisions_writeup_version"),
        ("evidence_versions", ["evidence_id", "kind"], "ix_evidence_versions_evidence_kind"),
        ("audit_logs", ["actor_id", "created_at"], "ix_audit_logs_actor_created"),
        ("notifications", ["user_id", "read_at"], "ix_notifications_user_read"),
    ]:
        if name not in existing_indexes:
            op.create_index(name, table, columns)


def downgrade():
    op.drop_index("ix_user_invites_expires_at", "user_invites")
    op.drop_index("ix_user_invites_email", "user_invites")
    op.drop_index("ix_user_invites_token_hash", "user_invites")
    op.drop_table("user_invites")

    for table, name in [
        ("ai_jobs", "ix_ai_jobs_owner_created"),
        ("writeup_revisions", "ix_writeup_revisions_writeup_version"),
        ("evidence_versions", "ix_evidence_versions_evidence_kind"),
        ("audit_logs", "ix_audit_logs_actor_created"),
        ("notifications", "ix_notifications_user_read"),
    ]:
        op.drop_index(name, table_name=table)
