# SPDX-License-Identifier: MIT
import time

from fastapi.testclient import TestClient

from app import totp
from app.config import settings

PASSWORD = "Strong-password-123!"
RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"


def test_rfc6238_vector_and_window():
    assert totp.code_at(RFC_SECRET, 59 // 30) == "287082"
    assert totp.verify(RFC_SECRET, "287082", now=59) == 1
    assert totp.verify(RFC_SECRET, "287082", last_step=1, now=59) is None
    assert totp.verify(RFC_SECRET, "287082", now=59 + 300) is None
    assert totp.verify(RFC_SECRET, "abcdef", now=59) is None


def test_secret_is_encrypted_roundtrip():
    token = totp.encrypt("ABC")
    assert "ABC" not in token and totp.decrypt(token) == "ABC"
    assert totp.decrypt("garbage") is None


def _enable(client, auth):
    setup = client.post("/api/v1/auth/2fa/setup", headers=auth["headers"], json={"password": PASSWORD}).json()
    secret = setup["secret"]
    assert setup["otpauth_uri"].startswith("otpauth://totp/")
    step = int(time.time() // 30)
    codes = client.post("/api/v1/auth/2fa/enable", headers=auth["headers"], json={"code": totp.code_at(secret, step)})
    assert codes.status_code == 200
    return secret, codes.json()["recovery_codes"], step


def test_login_requires_second_factor_after_enabling(auth, client, db, monkeypatch):
    monkeypatch.setattr(settings, "login_rate_limit", 100)
    secret, recovery, step = _enable(client, auth)
    assert client.get("/api/v1/auth/me").json()["user"]["totp_enabled"] is True
    from sqlalchemy import select
    from app import models as m
    assert PASSWORD not in (db.scalar(select(m.User.totp_secret)) or "") and secret not in (db.scalar(select(m.User.totp_secret)) or "")
    body = {"email": "owner@example.org", "password": PASSWORD}
    other = TestClient(client.app)
    missing = other.post("/api/v1/auth/login", json=body)
    assert missing.status_code == 401 and missing.json()["error"]["code"] == "totp_required"
    assert other.post("/api/v1/auth/login", json={**body, "totp_code": "000000"}).status_code == 401
    wrong_password = other.post("/api/v1/auth/login", json={**body, "password": "nope-nope-nope-1", "totp_code": totp.code_at(secret, step + 1)})
    assert wrong_password.status_code == 401 and wrong_password.json()["error"]["code"] != "totp_required"
    ok = other.post("/api/v1/auth/login", json={**body, "totp_code": totp.code_at(secret, step + 1)})
    assert ok.status_code == 200
    replay = TestClient(client.app).post("/api/v1/auth/login", json={**body, "totp_code": totp.code_at(secret, step + 1)})
    assert replay.status_code == 401


def test_recovery_code_is_single_use(auth, client, monkeypatch):
    monkeypatch.setattr(settings, "login_rate_limit", 100)
    _, recovery, _ = _enable(client, auth)
    body = {"email": "owner@example.org", "password": PASSWORD, "totp_code": recovery[0]}
    assert TestClient(client.app).post("/api/v1/auth/login", json=body).status_code == 200
    assert TestClient(client.app).post("/api/v1/auth/login", json=body).status_code == 401
    assert len(recovery) == 8


def test_disable_requires_password_and_code(auth, client):
    secret, recovery, step = _enable(client, auth)
    assert client.post("/api/v1/auth/2fa/disable", headers=auth["headers"],
                       json={"password": "bad-password-123", "code": recovery[1]}).status_code == 403
    assert client.post("/api/v1/auth/2fa/disable", headers=auth["headers"],
                       json={"password": PASSWORD, "code": recovery[1]}).status_code == 200
    assert client.get("/api/v1/auth/me").json()["user"]["totp_enabled"] is False
    assert TestClient(client.app).post("/api/v1/auth/login", json={"email": "owner@example.org", "password": PASSWORD}).status_code == 200


def test_enable_rejects_wrong_code_and_double_setup(auth, client):
    client.post("/api/v1/auth/2fa/setup", headers=auth["headers"], json={"password": PASSWORD})
    assert client.post("/api/v1/auth/2fa/enable", headers=auth["headers"], json={"code": "123456"}).status_code == 422
    assert client.post("/api/v1/auth/2fa/setup", headers=auth["headers"], json={"password": PASSWORD}).status_code == 200
    assert client.post("/api/v1/auth/2fa/setup").status_code == 403


def test_cli_disable_2fa(auth, client, db, engine, monkeypatch):
    import io
    from sqlalchemy.orm import sessionmaker
    from app import cli as cli_module
    _enable(client, auth)
    monkeypatch.setattr(cli_module, "SessionLocal", sessionmaker(engine, expire_on_commit=False))
    monkeypatch.setattr("sys.argv", ["cli", "disable-2fa", "--email", "owner@example.org"])
    cli_module.main()
    assert TestClient(client.app).post("/api/v1/auth/login", json={"email": "owner@example.org", "password": PASSWORD}).status_code == 200


def test_setup_requires_password(auth, client):
    assert client.post("/api/v1/auth/2fa/setup", headers=auth["headers"], json={"password": "wrong-password-1"}).status_code == 403
    assert client.post("/api/v1/auth/2fa/setup", headers=auth["headers"], json={}).status_code == 422


def test_enabling_and_disabling_revoke_other_sessions(auth_factory, client):
    first = auth_factory("rev@example.org")
    other = TestClient(client.app)
    assert other.post("/api/v1/auth/login", json={"email": "rev@example.org", "password": PASSWORD}).status_code == 200
    csrf = client.get("/api/v1/auth/me").json()["csrf_token"]
    headers = {"X-CSRF-Token": csrf}
    secret = client.post("/api/v1/auth/2fa/setup", headers=headers, json={"password": PASSWORD}).json()["secret"]
    ok = client.post("/api/v1/auth/2fa/enable", headers=headers, json={"code": totp.code_at(secret, int(time.time() // 30))})
    assert ok.status_code == 200
    assert other.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/auth/me").status_code == 200
