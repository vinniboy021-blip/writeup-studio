# SPDX-License-Identifier: MIT
import hashlib
import hmac
import io
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app import models as m
from app.config import settings
from app import webhook


@pytest.fixture
def receiver():
    seen = []
    got = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            seen.append({"headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
            self.send_response(204)
            self.end_headers()
            got.set()

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}/hook", seen, got
    server.shutdown()


def test_emit_is_noop_without_url(monkeypatch):
    monkeypatch.setattr(settings, "webhook_url", "")
    started = []
    monkeypatch.setattr(threading.Thread, "start", lambda self: started.append(1))
    webhook.emit("review.decided", {"a": 1})
    assert started == []


def test_emit_posts_signed_payload(receiver, monkeypatch):
    url, seen, got = receiver
    monkeypatch.setattr(settings, "webhook_url", url)
    monkeypatch.setattr(settings, "webhook_secret", "s" * 20)
    webhook.emit("review.decided", {"review_id": "r1", "decision": "approved"})
    assert got.wait(5)
    request = seen[0]
    expected = "sha256=" + hmac.new(b"s" * 20, request["body"], hashlib.sha256).hexdigest()
    assert request["headers"]["x-ctf-signature"] == expected
    assert request["headers"]["x-ctf-event"] == "review.decided"
    payload = json.loads(request["body"])
    assert payload["event"] == "review.decided" and payload["payload"]["review_id"] == "r1"


def test_unsigned_when_no_secret_and_failures_do_not_raise(receiver, monkeypatch):
    url, seen, got = receiver
    monkeypatch.setattr(settings, "webhook_url", url)
    monkeypatch.setattr(settings, "webhook_secret", "")
    webhook._send("x", {})
    assert "x-ctf-signature" not in seen[0]["headers"]
    monkeypatch.setattr(settings, "webhook_url", "http://127.0.0.1:1/unreachable")
    webhook._send("x", {})


def test_production_requires_webhook_secret():
    from app.config import Settings
    base = dict(environment="production", cookie_secure=True, database_url="postgresql://u:p@db/x", secret_key="k" * 40,
                rate_limit_backend="redis", cors_origins="https://x.example", queue_enabled=True, metrics_token="m" * 16)
    Settings(**base)
    with pytest.raises(ValueError):
        Settings(**base, webhook_url="https://hooks.example/x")
    Settings(**base, webhook_url="https://hooks.example/x", webhook_secret="w" * 16)


@pytest.fixture
def cli(engine, monkeypatch):
    from app import cli as cli_module
    monkeypatch.setattr(cli_module, "SessionLocal", sessionmaker(engine, expire_on_commit=False))

    def run(*argv, stdin=""):
        monkeypatch.setattr("sys.argv", ["cli", *argv])
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
        cli_module.main()

    return run


def test_cli_create_admin_reset_and_disable(cli, db, capsys):
    cli("create-admin", "--email", "Root@Example.org", "--password-stdin", stdin="Initial-strong-pass-1!\n")
    user = db.scalar(select(m.User).where(m.User.email == "root@example.org"))
    assert user.is_admin and user.is_active
    old_hash = user.password_hash
    db.add(m.SessionModel(user_id=user.id, token_hash="h" * 64, csrf_token="c", expires_at=user.created_at.replace(year=2999)))
    db.commit()
    cli("reset-password", "--email", "root@example.org", "--password-stdin", stdin="Brand-new-strong-pass-2!\n")
    db.expire_all()
    user = db.scalar(select(m.User).where(m.User.email == "root@example.org"))
    assert user.password_hash != old_hash
    assert db.scalar(select(m.SessionModel).where(m.SessionModel.user_id == user.id)).revoked_at is not None
    cli("disable-user", "--email", "root@example.org")
    db.expire_all()
    assert db.scalar(select(m.User).where(m.User.email == "root@example.org")).is_active is False
    actions = {row.action for row in db.scalars(select(m.AuditLog))}
    assert {"admin.cli.create-admin", "admin.cli.reset-password", "admin.cli.disable-user"} <= actions
    assert "Nenhuma senha foi registrada" in capsys.readouterr().out


def test_cli_rejects_duplicates_unknown_users_and_short_passwords(cli):
    cli("create-admin", "--email", "a@example.org", "--password-stdin", stdin="Initial-strong-pass-1!\n")
    with pytest.raises(SystemExit):
        cli("create-admin", "--email", "a@example.org", "--password-stdin", stdin="Initial-strong-pass-1!\n")
    with pytest.raises(SystemExit):
        cli("disable-user", "--email", "ghost@example.org")
    with pytest.raises(SystemExit):
        cli("reset-password", "--email", "a@example.org", "--password-stdin", stdin="short\n")
