# SPDX-License-Identifier: MIT
from datetime import timedelta

from sqlalchemy import select

from app import models as m
from app.db import utcnow
from app.maintenance import run_cleanup
from app.modules.evidence import storage


def _user(db, email="u@example.org"):
    u = m.User(email=email, name="U", password_hash="x")
    db.add(u); db.flush()
    return u


def test_cleanup_removes_only_old_expired_rows(db):
    u = _user(db)
    old, recent = utcnow() - timedelta(days=30), utcnow() - timedelta(days=1)
    db.add_all([
        m.SessionModel(user_id=u.id, token_hash="a" * 64, csrf_token="c", expires_at=old),
        m.SessionModel(user_id=u.id, token_hash="b" * 64, csrf_token="c", expires_at=recent),
        m.SessionModel(user_id=u.id, token_hash="c" * 64, csrf_token="c", expires_at=utcnow() + timedelta(days=1)),
        m.UserInvite(token_hash="d" * 64, created_by=u.id, expires_at=utcnow() - timedelta(days=90)),
        m.UserInvite(token_hash="e" * 64, created_by=u.id, expires_at=utcnow() + timedelta(days=1)),
    ])
    db.commit()
    result = run_cleanup(db)
    assert result["sessions"] == 1 and result["user_invites"] == 1
    assert {s.token_hash[0] for s in db.scalars(select(m.SessionModel))} == {"b", "c"}


def test_cleanup_purges_expired_deleted_evidence_and_objects(db, tmp_path, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path)); monkeypatch.setattr(settings, "storage_backend", "local")
    u = _user(db)
    storage.put_object("evidences/e1/original/a.txt", b"data", "text/plain")
    old = utcnow() - timedelta(days=settings.retention_days + 5)
    keep = m.Evidence(owner_id=u.id, name="k", origin="o", sha256="1" * 64, size=1, mime_type="text/plain",
                      storage_key="evidences/e2/original/b.txt", deleted_at=utcnow())
    gone = m.Evidence(owner_id=u.id, name="g", origin="o", sha256="2" * 64, size=4, mime_type="text/plain",
                      storage_key="evidences/e1/original/a.txt", deleted_at=old)
    db.add_all([keep, gone]); db.commit()
    result = run_cleanup(db)
    assert result["evidences"] == 1
    assert not (tmp_path / "evidences/e1/original/a.txt").exists()
    assert [e.name for e in db.scalars(select(m.Evidence))] == ["k"]
