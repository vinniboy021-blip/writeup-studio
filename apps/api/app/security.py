# SPDX-License-Identifier: MIT
"""Session authentication, CSRF, scoped RBAC and auditable actions."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time
from collections import OrderedDict, deque
from contextvars import ContextVar
from typing import Annotated

from fastapi import Depends, HTTPException, Request
from pwdlib import PasswordHash
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db, utcnow
from app.models import AuditLog, SessionModel, Team, TeamMember, User, WriteupTemplate


DB = Annotated[Session, Depends(get_db)]
password_hash = PasswordHash.recommended()  # Argon2id only; startup fails when unavailable.
correlation_id: ContextVar[str | None] = ContextVar("correlation_id", default=None)
_dummy_hash = password_hash.hash(secrets.token_urlsafe(32))
_rate_lock = threading.Lock()
_attempts: OrderedDict[str, deque[float]] = OrderedDict()
_redis_client = None
_redis_lock = threading.Lock()


def _get_redis():
    global _redis_client
    if _redis_client is not None:
        return _redis_client
    with _redis_lock:
        if _redis_client is None:
            import redis
            _redis_client = redis.Redis.from_url(
                settings.redis_url, socket_timeout=2, socket_connect_timeout=2
            )
    return _redis_client


def digest(value: str) -> str:
    """HMAC-SHA256 keyed with SECRET_KEY. Prevents length-extension attacks on
    tokens stored in the database (sessions, invites, download tickets)."""
    return hmac.new(settings.secret_key.encode(), value.encode(), hashlib.sha256).hexdigest()


def verify_password(value: str, encoded: str | None) -> bool:
    candidate = encoded if encoded and encoded.startswith("$argon2id$") else _dummy_hash
    try:
        valid = password_hash.verify(value, candidate)
    except Exception:
        return False
    return bool(encoded and encoded.startswith("$argon2id$") and valid)


_LOCKOUT_THRESHOLD = 10  # consecutive failures before lockout
_LOCKOUT_WINDOW = 900    # 15 minutes


def account_lockout_check(key: str) -> None:
    """Raise 429 if the account has exceeded consecutive login failures.

    Fails closed (503) on Redis errors, consistent with rate_limit behaviour.
    """
    safe_key = "ctf:lockout:" + digest(key)
    if settings.rate_limit_backend == "redis":
        import redis
        try:
            count = int(_get_redis().get(safe_key) or 0)
        except redis.RedisError as exc:
            raise HTTPException(503, "Proteção de autenticação temporariamente indisponível") from exc
        if count >= _LOCKOUT_THRESHOLD:
            raise HTTPException(429, "Conta temporariamente bloqueada por excesso de tentativas",
                                headers={"Retry-After": str(_LOCKOUT_WINDOW)})
    else:
        now = time.monotonic()
        safe_mem = "ctf:lockout_mem:" + safe_key
        with _rate_lock:
            values = _attempts.get(safe_mem, deque())
            while values and now - values[0] >= _LOCKOUT_WINDOW:
                values.popleft()
            if len(values) >= _LOCKOUT_THRESHOLD:
                raise HTTPException(429, "Conta temporariamente bloqueada por excesso de tentativas",
                                    headers={"Retry-After": str(_LOCKOUT_WINDOW)})


def account_lockout_record(key: str, success: bool) -> None:
    """Increment failure counter on failure; clear on success."""
    safe_key = "ctf:lockout:" + digest(key)
    if settings.rate_limit_backend == "redis":
        import redis
        try:
            client = _get_redis()
            if success:
                client.delete(safe_key)
            else:
                pipe = client.pipeline()
                pipe.incr(safe_key)
                pipe.expire(safe_key, _LOCKOUT_WINDOW)
                pipe.execute()
        except redis.RedisError:
            pass  # record is best-effort; check is fail-closed
    else:
        now = time.monotonic()
        safe_mem = "ctf:lockout_mem:" + safe_key
        with _rate_lock:
            if success:
                _attempts.pop(safe_mem, None)
            else:
                values = _attempts.setdefault(safe_mem, deque())
                _attempts.move_to_end(safe_mem)
                while values and now - values[0] >= _LOCKOUT_WINDOW:
                    values.popleft()
                values.append(now)


def rate_limit(key: str, limit: int, window: int) -> None:
    """Atomic Redis fixed window; bounded sliding windows for local development."""
    safe_key = "ctf:rate:" + digest(key)
    if settings.rate_limit_backend == "redis":
        import redis

        try:
            client = _get_redis()
            count = int(client.eval(  # type: ignore[no-untyped-call]
                "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
                1,
                safe_key,
                str(window),
            ))
        except redis.RedisError as exc:
            raise HTTPException(503, "Proteção de autenticação temporariamente indisponível") from exc
        if count > limit:
            raise HTTPException(429, "Limite de tentativas excedido", headers={"Retry-After": str(window)})
        return
    now = time.monotonic()
    with _rate_lock:
        values = _attempts.setdefault(safe_key, deque())
        _attempts.move_to_end(safe_key)
        while values and now - values[0] >= window:
            values.popleft()
        if len(values) >= limit:
            raise HTTPException(429, "Limite de tentativas excedido", headers={"Retry-After": str(window)})
        values.append(now)
        while len(_attempts) > 10000:
            _attempts.popitem(last=False)


def check_request_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    sec_fetch_site = request.headers.get("sec-fetch-site")
    if origin and origin.rstrip("/") not in settings.allowed_origins:
        raise HTTPException(403, "Origem não autorizada")
    # Block cross-site and same-site fetch metadata without Origin header.
    # Legitimate same-origin browser requests include Origin on mutations, so
    # absence of Origin with a non-same-origin Sec-Fetch-Site is anomalous.
    if sec_fetch_site in {"cross-site", "same-site"} and not origin:
        raise HTTPException(403, "Origem não autorizada")


def get_actor(request: Request, db: DB) -> User:
    token = request.cookies.get("ctf_session", "")
    if not token or len(token) > 200:
        raise HTTPException(401, "Autenticação necessária")
    session = db.scalar(
        select(SessionModel).where(
            SessionModel.token_hash == digest(token),
            SessionModel.revoked_at.is_(None),
            SessionModel.expires_at > utcnow(),
        )
    )
    if session is None:
        raise HTTPException(401, "Sessão inválida ou expirada")
    # Enforce inactivity timeout when configured.
    if settings.session_inactivity_hours > 0:
        from datetime import timedelta
        cutoff = utcnow() - timedelta(hours=settings.session_inactivity_hours)
        last_seen = session.last_active_at or session.created_at
        if last_seen < cutoff:
            session.revoked_at = utcnow()
            db.commit()
            raise HTTPException(401, "Sessão expirada por inatividade")
    actor = db.get(User, session.user_id)
    if actor is None or not actor.is_active:
        raise HTTPException(401, "Usuário indisponível")
    # Update last_active_at at most once per minute. Use a targeted UPDATE so
    # the session object stays clean — read-only routes never call db.commit()
    # themselves, so this is the only write on a GET. Wrapped in try/except so
    # a transient DB hiccup never breaks authentication.
    now = utcnow()
    if session.last_active_at is None or (now - session.last_active_at).total_seconds() > 60:
        try:
            from sqlalchemy import update as sa_update
            db.execute(
                sa_update(SessionModel)
                .where(SessionModel.id == session.id)
                .values(last_active_at=now)
                .execution_options(synchronize_session=False)
            )
            db.commit()
        except Exception:
            db.rollback()
    request.state.session = session
    request.state.actor_id = actor.id
    return actor


def require_csrf(request: Request, actor: Annotated[User, Depends(get_actor)]) -> User:
    check_request_origin(request)
    token = request.headers.get("X-CSRF-Token", "")
    session = request.state.session
    if not token or not secrets.compare_digest(token, session.csrf_token):
        raise HTTPException(403, "Token CSRF inválido")
    return actor


_TEAM_ACTIONS = {
    "read": {"manager", "editor", "reviewer", "viewer"},
    "write": {"manager", "editor"},
    "edit": {"manager", "editor"},
    "create": {"manager", "editor"},
    "delete": {"manager", "editor"},
    "comment": {"manager", "editor", "reviewer"},
    "review": {"manager", "reviewer"},
    "approve": {"manager", "reviewer"},
    "publish": {"manager", "editor"},
    "export": {"manager", "editor", "reviewer", "viewer"},
    "manage": {"manager"},
    "invite": {"manager"},
}


def authorize_team(db: Session, actor: User, team_id: str, action: str = "read") -> Team:
    team = db.get(Team, team_id)
    if team is None:
        raise HTTPException(404, "Equipe não encontrada")
    if actor.is_admin:
        return team
    role = db.scalar(select(TeamMember.role).where(TeamMember.team_id == team_id, TeamMember.user_id == actor.id))
    if role not in _TEAM_ACTIONS.get(action, set()):
        raise HTTPException(403, "Permissão insuficiente na equipe")
    return team


def authorize(db: Session, actor: User, resource, action: str = "read"):
    if resource is None or getattr(resource, "deleted_at", None) is not None:
        raise HTTPException(404, "Recurso não encontrado")
    if actor.is_admin:
        return resource
    if isinstance(resource, WriteupTemplate) and resource.owner_id is None and resource.team_id is None:
        if action in {"read", "export"}:
            return resource
        raise HTTPException(403, "Templates globais são administrados pela operação")
    if getattr(resource, "visibility", "private") == "team":
        team_id = getattr(resource, "team_id", None)
        if not team_id:
            raise HTTPException(404, "Recurso não encontrado")
        authorize_team(db, actor, team_id, action)
        return resource
    if getattr(resource, "owner_id", None) != actor.id:
        raise HTTPException(404, "Recurso não encontrado")
    if action in {"review", "approve"}:
        raise HTTPException(403, "O autor não pode aprovar seu próprio documento")
    return resource


def visible_query(statement, model, actor: User, db: Session):
    if hasattr(model, "deleted_at"):
        statement = statement.where(model.deleted_at.is_(None))
    if actor.is_admin:
        return statement
    teams = select(TeamMember.team_id).where(TeamMember.user_id == actor.id)
    conditions = [model.owner_id == actor.id]
    if hasattr(model, "visibility") and hasattr(model, "team_id"):
        # Owner access does not bypass current team membership for team resources.
        conditions = [
            ((model.owner_id == actor.id) & (model.visibility != "team")),
            ((model.visibility == "team") & model.team_id.in_(teams)),
        ]
    elif hasattr(model, "team_id"):
        conditions.append(model.team_id.in_(teams))
    if model is WriteupTemplate:
        conditions.append(model.owner_id.is_(None) & model.team_id.is_(None))
    return statement.where(or_(*conditions))


def audit(db: Session, actor: User | None, action: str, entity_type: str, entity_id: str, details: dict | None = None):
    entry = AuditLog(
        actor_id=actor.id if actor else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        details=details or {},
        correlation_id=correlation_id.get(),
    )
    db.add(entry)
    return entry


# Compatibility names for early releases.
actor = get_actor
csrf = require_csrf
ph = password_hash
