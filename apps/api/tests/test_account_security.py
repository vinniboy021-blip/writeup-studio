# SPDX-License-Identifier: MIT
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from app import models as m
from app.config import settings
from app.db import utcnow

PASSWORD = "Strong-password-123!"


def _login(client, email, password=PASSWORD):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def test_account_lockout_blocks_even_the_correct_password(client, monkeypatch):
    monkeypatch.setattr(settings, "login_rate_limit", 100)
    client.post("/api/v1/auth/register", json={"email": "lock@example.org", "name": "L", "password": PASSWORD})
    client.cookies.clear()
    codes = [_login(client, "lock@example.org", "wrong-password-xx").status_code for _ in range(10)]
    assert codes == [401] * 10
    blocked = _login(client, "lock@example.org")
    assert blocked.status_code == 429 and "Retry-After" in blocked.headers


def test_successful_login_resets_failure_counter(client, monkeypatch):
    monkeypatch.setattr(settings, "login_rate_limit", 100)
    client.post("/api/v1/auth/register", json={"email": "reset@example.org", "name": "R", "password": PASSWORD})
    client.cookies.clear()
    for _ in range(9):
        assert _login(client, "reset@example.org", "wrong-password-xx").status_code == 401
    assert _login(client, "reset@example.org").status_code == 200
    for _ in range(9):
        assert _login(client, "reset@example.org", "wrong-password-xx").status_code == 401
    assert _login(client, "reset@example.org").status_code == 200


def test_inactivity_timeout_revokes_session_and_activity_is_tracked(auth, client, db, monkeypatch):
    monkeypatch.setattr(settings, "session_inactivity_hours", 1)
    row = db.scalars(select(m.SessionModel)).first()
    assert client.get("/api/v1/auth/me", cookies=auth["cookies"]).status_code == 200
    db.refresh(row)
    assert row.last_active_at is not None
    row.last_active_at = utcnow() - timedelta(hours=2)
    db.commit()
    assert client.get("/api/v1/auth/me", cookies=auth["cookies"]).status_code == 401
    db.refresh(row)
    assert row.revoked_at is not None


def test_inactivity_disabled_by_default(auth, client, db):
    row = db.scalars(select(m.SessionModel)).first()
    row.last_active_at = utcnow() - timedelta(days=30)
    db.commit()
    assert settings.session_inactivity_hours == 0
    assert client.get("/api/v1/auth/me", cookies=auth["cookies"]).status_code == 200


def test_revoke_all_keeps_only_current_session(auth_factory, client):
    first = auth_factory("multi@example.org")
    other = TestClient(client.app)
    r = _login(other, "multi@example.org")
    assert r.status_code == 200
    csrf = r.json()["csrf_token"]
    done = other.delete("/api/v1/auth/sessions", headers={"X-CSRF-Token": csrf})
    assert done.status_code == 200 and done.json()["ok"] is True
    assert client.get("/api/v1/auth/me", cookies=first["cookies"]).status_code == 401
    assert other.get("/api/v1/auth/me").status_code == 200


def test_revoke_all_requires_csrf(auth, client):
    assert client.delete("/api/v1/auth/sessions", cookies=auth["cookies"]).status_code == 403


def _make_admin(db, email):
    user = db.scalar(select(m.User).where(m.User.email == email))
    user.is_admin = True
    db.commit()


def test_user_invite_is_required_and_single_use_when_registration_closed(auth_factory, client, db, monkeypatch):
    admin = auth_factory("admin@example.org")
    _make_admin(db, "admin@example.org")
    created = client.post("/api/v1/auth/admin/invites", json={"email": "Guest@Example.org"}, headers=admin["headers"])
    assert created.status_code == 201
    token = created.json()["token"]
    assert client.post("/api/v1/auth/admin/invites", json={"email": "guest@example.org"},
                       headers=admin["headers"]).status_code == 409
    monkeypatch.setattr(settings, "registration_enabled", False)
    guest = TestClient(client.app)
    body = {"email": "guest@example.org", "name": "G", "password": PASSWORD}
    assert guest.post("/api/v1/auth/register", json=body).status_code == 403
    assert guest.post("/api/v1/auth/register", json={**body, "email": "other@example.org", "invite_token": token}).status_code == 403
    assert guest.post("/api/v1/auth/register", json={**body, "invite_token": token}).status_code == 201
    assert TestClient(client.app).post("/api/v1/auth/register", json={**body, "email": "x@example.org", "invite_token": token}).status_code == 403


def test_user_invites_are_admin_only_and_revocable(auth_factory, client, db):
    admin = auth_factory("boss@example.org")
    _make_admin(db, "boss@example.org")
    invite = client.post("/api/v1/auth/admin/invites", json={}, headers=admin["headers"]).json()
    listing = client.get("/api/v1/auth/admin/invites").json()
    assert listing["total"] == 1 and "token" not in listing["items"][0]
    assert client.delete(f"/api/v1/auth/admin/invites/{invite['id']}", headers=admin["headers"]).status_code == 200
    plain = auth_factory("plain@example.org")
    assert client.post("/api/v1/auth/admin/invites", json={}, headers=plain["headers"]).status_code == 403
    assert client.get("/api/v1/auth/admin/invites").status_code == 403


def test_team_invite_preview_does_not_consume_and_checks_email(auth_factory, client):
    owner = auth_factory("owner2@example.org")
    team = client.post("/api/v1/teams", json={"name": "Red Team"}, headers=owner["headers"]).json()
    invite = client.post(f"/api/v1/teams/{team['id']}/invites", json={"email": "Friend@Example.org", "role": "editor"},
                         headers=owner["headers"]).json()
    token = invite["token"]
    friend = TestClient(client.app)
    reg = friend.post("/api/v1/auth/register", json={"email": "friend@example.org", "name": "F", "password": PASSWORD})
    preview = friend.get("/api/v1/teams/invites/preview", params={"token": token})
    assert preview.status_code == 200
    assert preview.json()["team_name"] == "Red Team" and preview.json()["role"] == "editor"
    assert friend.get("/api/v1/teams/invites/preview", params={"token": "nope" * 8}).status_code == 410
    stranger = TestClient(client.app)
    stranger.post("/api/v1/auth/register", json={"email": "stranger@example.org", "name": "S", "password": PASSWORD})
    assert stranger.get("/api/v1/teams/invites/preview", params={"token": token}).status_code == 403
    accepted = friend.post("/api/v1/teams/invites/accept", json={"token": token},
                           headers={"X-CSRF-Token": reg.json()["csrf_token"]})
    assert accepted.status_code == 200 and accepted.json()["role"] == "editor"
    assert friend.get("/api/v1/teams/invites/preview", params={"token": token}).status_code == 410


def test_password_change_revokes_other_sessions(auth_factory, client):
    first = auth_factory("pw@example.org")
    other = TestClient(client.app)
    csrf = _login(other, "pw@example.org").json()["csrf_token"]
    r = other.post("/api/v1/auth/password", headers={"X-CSRF-Token": csrf},
                   json={"current_password": PASSWORD, "new_password": "Another-strong-pass-456!"})
    assert r.status_code == 200
    assert client.get("/api/v1/auth/me", cookies=first["cookies"]).status_code == 401
    assert _login(TestClient(client.app), "pw@example.org", "Another-strong-pass-456!").status_code == 200
