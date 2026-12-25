# SPDX-License-Identifier: MIT
import io
import json
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app import models as m
from app.modules.workspace.repositories import paginated_cursor


def test_cursor_pagination_visits_every_row_once(db):
    base = datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc)
    for i in range(7):
        db.add(m.AuditLog(action="x", entity_type="t", entity_id=str(i), details={}, created_at=base + timedelta(minutes=i)))
    db.commit()
    seen, cursor = [], None
    for _ in range(10):
        rows, cursor = paginated_cursor(db, select(m.AuditLog), m.AuditLog, 3, cursor)
        seen += [r.entity_id for r in rows]
        if not cursor:
            break
    assert seen == ["6", "5", "4", "3", "2", "1", "0"]


def test_cursor_rejects_garbage(client, auth):
    r = client.get("/api/v1/evidences?cursor=nope", cookies=auth["cookies"])
    assert r.status_code == 422
    r = client.get("/api/v1/evidences?cursor=&sort=name", cookies=auth["cookies"])
    assert r.status_code == 422


def test_invalid_tag_is_422_not_500(auth):
    r = auth["client"].post("/api/v1/evidences", headers=auth["headers"],
                            files={"file": ("a.txt", io.BytesIO(b"hello"), "text/plain")},
                            data={"tags": json.dumps([""]), "origin": "x"})
    assert r.status_code == 422


def test_duplicate_registration_costs_same_hashing(client, monkeypatch):
    from app.security import password_hash
    calls = []
    original = password_hash.hash
    monkeypatch.setattr(password_hash, "hash", lambda value: calls.append(1) or original(value))
    body = {"email": "dup@example.org", "name": "Dup", "password": "Strong-password-123!"}
    assert client.post("/api/v1/auth/register", json=body).status_code == 201
    first = len(calls)
    calls.clear()
    assert client.post("/api/v1/auth/register", json=body).status_code == 201
    assert len(calls) == first == 1


def test_html_export_keeps_embedded_images():
    from app.modules.studio.exporting import render_markdown
    uid = "12345678-1234-1234-1234-123456789012"
    html = render_markdown(f"![cap](evidence:{uid})", {uid: {"data_url": "data:image/png;base64,AAAA"}})
    assert 'src="data:image/png;base64,AAAA"' in html


def test_kali_json_summary_accepts_many_objects():
    from app.modules.integrations.kali_bridge import execute
    payload = ("[" + ",".join(["{}"] * 120) + "]").encode()
    import base64
    result = execute("artifact_json_summary", {"artifact_base64": base64.b64encode(payload).decode(), "name": "a.json"})
    assert not result["isError"]


def test_webhook_url_must_be_http():
    import pytest
    from app.config import Settings
    with pytest.raises(ValueError):
        Settings(webhook_url="file:///etc/passwd")
