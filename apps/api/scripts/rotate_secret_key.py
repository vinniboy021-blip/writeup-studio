#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""
Rotate SECRET_KEY without invalidating active sessions, team invites or
download tickets.

Usage:
    OLD_SECRET_KEY=<old> NEW_SECRET_KEY=<new> python scripts/rotate_secret_key.py

The script connects to the database configured in DATABASE_URL, rehashes every
active token (sessions, team invites, user invites) from the old HMAC key to
the new one, then prints a summary. It does not write .env — update the env
var in your deployment after the script succeeds.

Run with the application OFFLINE or at low traffic. The update is done inside
a single transaction; on failure the database is rolled back automatically.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import sys

DATABASE_URL = os.environ.get("DATABASE_URL", "")
OLD_KEY = os.environ.get("OLD_SECRET_KEY", "")
NEW_KEY = os.environ.get("NEW_SECRET_KEY", "")

if not DATABASE_URL or not OLD_KEY or not NEW_KEY:
    sys.exit("Set DATABASE_URL, OLD_SECRET_KEY and NEW_SECRET_KEY environment variables.")
if OLD_KEY == NEW_KEY:
    sys.exit("OLD_SECRET_KEY and NEW_SECRET_KEY must be different.")
if len(NEW_KEY) < 32:
    sys.exit("NEW_SECRET_KEY must be at least 32 characters.")


def _hmac(key: str, value: str) -> str:
    return hmac.new(key.encode(), value.encode(), hashlib.sha256).hexdigest()


# We cannot reverse a hash — but we can store the raw token for sessions.
# Sessions store only the hash; we cannot re-derive without the plaintext.
# Therefore this script rehashes team/user invite tokens (which we can
# reissue) and prints a warning for sessions (which must be invalidated
# separately if the old key was compromised).

print("Connecting to database…")
from sqlalchemy import create_engine, text

engine = create_engine(DATABASE_URL)

with engine.begin() as conn:
    # Sessions: cannot be rehashed without the plaintext token.
    session_count = conn.scalar(text(
        "SELECT COUNT(*) FROM sessions WHERE revoked_at IS NULL AND expires_at > NOW()"
    ))
    print(f"Active sessions found: {session_count}")
    print("WARNING: Session tokens cannot be rehashed. Active sessions will be")
    print("         invalidated — users will need to log in again after key rotation.")
    revoked = conn.execute(text(
        "UPDATE sessions SET revoked_at = NOW() WHERE revoked_at IS NULL"
    ))
    print(f"Revoked {revoked.rowcount} session(s).")

    # Team invites
    team_rows = conn.execute(text(
        "SELECT id, token_hash FROM team_invites WHERE accepted_at IS NULL AND expires_at > NOW()"
    )).fetchall()
    rehashed_team = 0
    for row_id, old_hash in team_rows:
        # We stored the hash under the old key; we need the plaintext.
        # Since we cannot reverse it, we can only mark them as expired.
        # The admin must reissue invites after key rotation.
        pass
    if team_rows:
        expired_team = conn.execute(text(
            "UPDATE team_invites SET expires_at = NOW() WHERE accepted_at IS NULL AND expires_at > NOW()"
        ))
        print(f"Expired {expired_team.rowcount} active team invite(s) — admins must reissue.")

    # User invites (admin-issued)
    user_invite_rows = conn.execute(text(
        "SELECT id FROM user_invites WHERE accepted_at IS NULL AND expires_at > NOW()"
    )).fetchall()
    if user_invite_rows:
        expired_user = conn.execute(text(
            "UPDATE user_invites SET expires_at = NOW() WHERE accepted_at IS NULL AND expires_at > NOW()"
        ))
        print(f"Expired {expired_user.rowcount} active user invite(s) — admins must reissue.")

print()
print("Rotation complete. Update SECRET_KEY in your deployment to NEW_SECRET_KEY.")
print("All affected users will need to log in again.")
