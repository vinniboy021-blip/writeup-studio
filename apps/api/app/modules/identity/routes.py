# SPDX-License-Identifier: MIT
import secrets
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update

from app.config import settings

from app.db import utcnow
from app.models import SessionModel, User, UserInvite
from app.modules.identity import services
from app import totp
from app.modules.identity.schemas import LoginIn, PasswordIn, RegisterIn, TotpCode, TotpDisable, TotpSetup
from app.schemas import UserOut
from app.security import (
    DB,
    audit,
    check_request_origin,
    digest,
    get_actor,
    password_hash,
    rate_limit,
    require_csrf,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["Autenticação"])
Actor = Annotated[User, Depends(get_actor)]
Writer = Annotated[User, Depends(require_csrf)]


def login_limit(request: Request, email: str):
    # Use the TCP peer address for the IP rate-limit bucket so clients cannot
    # forge X-Real-IP to bypass it. X-Real-IP from nginx is only trusted for
    # logging (see proxy_params_studio). In production the peer is always nginx.
    ip = request.client.host if request.client else "unknown"
    rate_limit("auth:ip:" + ip, settings.login_rate_limit * 10, settings.login_rate_window_seconds)
    rate_limit("auth:account:" + email.lower(), settings.login_rate_limit, settings.login_rate_window_seconds)
    check_request_origin(request)


@router.post("/register", status_code=201)
def register(data: RegisterIn, request: Request, response: Response, db: DB):
    login_limit(request, str(data.email))
    return services.register(db, data, request, response)


@router.post("/login")
def login(data: LoginIn, request: Request, response: Response, db: DB):
    login_limit(request, str(data.email))
    return services.login(db, data, request, response)


@router.get("/me")
def me(request: Request, response: Response, actor: Actor):
    response.headers["Cache-Control"] = "no-store"
    return {"user": UserOut.model_validate(actor).model_dump(), "csrf_token": request.state.session.csrf_token}


@router.post("/logout")
def logout(request: Request, response: Response, actor: Writer, db: DB):
    request.state.session.revoked_at = utcnow()
    audit(db, actor, "session.revoked", "session", request.state.session.id)
    db.commit()
    response.delete_cookie("ctf_session", path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")
    return {"ok": True}


@router.get("/sessions")
def sessions(request: Request, actor: Actor, db: DB):
    rows = db.scalars(
        select(SessionModel)
        .where(SessionModel.user_id == actor.id, SessionModel.revoked_at.is_(None), SessionModel.expires_at > utcnow())
        .order_by(SessionModel.created_at.desc())
        .limit(100)
    ).all()
    items = [
        {
            "id": row.id,
            "created_at": row.created_at,
            "expires_at": row.expires_at,
            "user_agent": row.user_agent,
            "current": row.id == request.state.session.id,
        }
        for row in rows
    ]
    return {"items": items, "total": len(items), "page": 1, "page_size": 100}


@router.delete("/sessions")
def revoke_all_sessions(request: Request, response: Response, actor: Writer, db: DB):
    """Revoke every session except the current one (panic button)."""
    db.execute(
        update(SessionModel)
        .where(
            SessionModel.user_id == actor.id,
            SessionModel.id != request.state.session.id,
            SessionModel.revoked_at.is_(None),
        )
        .values(revoked_at=utcnow())
    )
    audit(db, actor, "session.revoked_all", "user", actor.id)
    db.commit()
    return {"ok": True, "kept_session_id": request.state.session.id}


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: str, request: Request, response: Response, actor: Writer, db: DB):
    session = db.get(SessionModel, session_id)
    if session is None or session.user_id != actor.id:
        raise HTTPException(404, "Sessão não encontrada")
    session.revoked_at = utcnow()
    audit(db, actor, "session.revoked", "session", session.id)
    db.commit()
    if session.id == request.state.session.id:
        response.delete_cookie("ctf_session", path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")
    return {"ok": True}


@router.post("/password")
def change_password(data: PasswordIn, request: Request, actor: Writer, db: DB):
    rate_limit("password:" + actor.id, 5, 60)
    if not verify_password(data.current_password, actor.password_hash):
        raise HTTPException(403, "Senha atual inválida")
    actor.password_hash = password_hash.hash(data.new_password)
    db.execute(
        update(SessionModel)
        .where(SessionModel.user_id == actor.id, SessionModel.id != request.state.session.id)
        .values(revoked_at=utcnow())
    )
    request.state.session.csrf_token = __import__("secrets").token_urlsafe(32)
    audit(db, actor, "user.password_changed", "user", actor.id)
    db.commit()
    return {"ok": True, "csrf_token": request.state.session.csrf_token}


def _revoke_other_sessions(db, actor, request):
    db.execute(update(SessionModel).where(SessionModel.user_id == actor.id, SessionModel.id != request.state.session.id,
                                          SessionModel.revoked_at.is_(None)).values(revoked_at=utcnow()))


@router.post("/2fa/setup")
def totp_setup(data: TotpSetup, actor: Writer, db: DB):
    rate_limit("2fa:" + actor.id, 10, 60)
    # Exige a senha: uma sessão sequestrada não pode registrar um autenticador do atacante.
    if not verify_password(data.password, actor.password_hash):
        raise HTTPException(403, "Senha inválida")
    if actor.totp_enabled:
        raise HTTPException(409, "Autenticação em duas etapas já está ativa")
    secret = totp.new_secret()
    actor.totp_secret = totp.encrypt(secret)
    actor.totp_last_step = None
    db.commit()
    return {"secret": secret, "otpauth_uri": totp.provisioning_uri(actor.email, secret)}


@router.post("/2fa/enable")
def totp_enable(data: TotpCode, request: Request, actor: Writer, db: DB):
    rate_limit("2fa:" + actor.id, 10, 60)
    secret = totp.decrypt(actor.totp_secret) if actor.totp_secret else None
    if actor.totp_enabled or not secret:
        raise HTTPException(409, "Inicie a configuração antes de ativar")
    step = totp.verify(secret, data.code)
    if step is None:
        raise HTTPException(422, "Código inválido")
    codes = totp.new_recovery_codes()
    actor.totp_enabled = True
    actor.totp_last_step = step
    actor.recovery_codes = [digest("recovery:" + c) for c in codes]
    _revoke_other_sessions(db, actor, request)
    audit(db, actor, "user.2fa_enabled", "user", actor.id)
    db.commit()
    return {"enabled": True, "recovery_codes": codes}


@router.post("/2fa/disable")
def totp_disable(data: TotpDisable, request: Request, actor: Writer, db: DB):
    rate_limit("2fa:" + actor.id, 10, 60)
    if not actor.totp_enabled:
        raise HTTPException(409, "Autenticação em duas etapas não está ativa")
    if not verify_password(data.password, actor.password_hash) or not services.second_factor_ok(db, actor, data.code):
        raise HTTPException(403, "Senha ou código inválidos")
    actor.totp_enabled = False
    actor.totp_secret = None
    actor.totp_last_step = None
    actor.recovery_codes = None
    _revoke_other_sessions(db, actor, request)
    audit(db, actor, "user.2fa_disabled", "user", actor.id)
    db.commit()
    return {"enabled": False}


# ---------------------------------------------------------------------------
# Admin: user invite management
# ---------------------------------------------------------------------------

class InviteCreate(BaseModel):
    model_config = {"extra": "forbid"}
    email: str | None = None
    expires_hours: int = Field(default=48, ge=1, le=720)


def _require_admin(actor: Actor):
    if not actor.is_admin:
        raise HTTPException(403, "Requer privilégio de administrador")
    return actor


@router.post("/admin/invites", status_code=201, tags=["Admin"])
def create_invite(data: InviteCreate, actor: Writer, db: DB):
    _require_admin(actor)
    if data.email:
        existing = db.scalar(select(UserInvite).where(
            UserInvite.email == data.email.lower(),
            UserInvite.accepted_at.is_(None),
            UserInvite.expires_at > utcnow(),
        ))
        if existing:
            raise HTTPException(409, "Já existe convite ativo para este endereço")
    raw = secrets.token_urlsafe(32)
    invite = UserInvite(
        token_hash=digest(raw),
        email=data.email.lower() if data.email else None,
        created_by=actor.id,
        expires_at=utcnow() + timedelta(hours=data.expires_hours),
    )
    db.add(invite)
    audit(db, actor, "invite.created", "user_invite", invite.id, {"email": invite.email})
    db.commit()
    return {"id": invite.id, "token": raw, "email": invite.email,
            "expires_at": invite.expires_at, "created_by": actor.id}


@router.get("/admin/invites", tags=["Admin"])
def list_invites(actor: Actor, db: DB, page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=100)):
    _require_admin(actor)
    total = db.scalar(select(func.count()).select_from(UserInvite)) or 0
    rows = db.scalars(select(UserInvite).order_by(UserInvite.created_at.desc())
                      .offset((page - 1) * page_size).limit(page_size)).all()
    items = [{"id": r.id, "email": r.email, "created_by": r.created_by,
              "created_at": r.created_at, "expires_at": r.expires_at,
              "accepted_at": r.accepted_at, "accepted_by": r.accepted_by} for r in rows]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.delete("/admin/invites/{invite_id}", tags=["Admin"])
def revoke_invite(invite_id: str, actor: Writer, db: DB):
    _require_admin(actor)
    invite = db.get(UserInvite, invite_id)
    if not invite:
        raise HTTPException(404, "Convite não encontrado")
    db.delete(invite)
    audit(db, actor, "invite.revoked", "user_invite", invite_id)
    db.commit()
    return {"ok": True}
