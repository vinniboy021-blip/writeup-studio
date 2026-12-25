# SPDX-License-Identifier: MIT
"""Add last_active_at to sessions for inactivity timeout."""

from alembic import op
import sqlalchemy as sa
import app.db

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "sessions",
        sa.Column("last_active_at", app.db.UTCDateTime(), nullable=True),
    )
    op.create_index("ix_sessions_last_active_at", "sessions", ["last_active_at"])


def downgrade() -> None:
    op.drop_index("ix_sessions_last_active_at", table_name="sessions")
    op.drop_column("sessions", "last_active_at")
