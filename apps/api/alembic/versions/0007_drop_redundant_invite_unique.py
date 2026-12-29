# SPDX-License-Identifier: MIT
"""Drop the redundant UNIQUE constraint on user_invites.token_hash (a unique index already exists)."""

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE user_invites DROP CONSTRAINT IF EXISTS user_invites_token_hash_key")


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE user_invites ADD CONSTRAINT user_invites_token_hash_key UNIQUE (token_hash)")
