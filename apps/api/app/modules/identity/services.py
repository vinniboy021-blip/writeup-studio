# SPDX-License-Identifier: MIT
import secrets
import uuid
from datetime import timedelta

from fastapi import HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import totp
from app.config import settings
from app.db import utcnow
from app.models import ApplicationSetting, SessionModel, User, UserInvite
from app.schemas import UserOut
from app.security import account_lockout_check, account_lockout_record, audit, digest, password_hash, verify_password


def session_response(db: Session, user: User, response: Response, request: Request):
    raw = secrets.token_urlsafe(48)
    session = SessionModel(
        user_id=user.id,
        token_hash=digest(raw),
        csrf_token=secrets.token_urlsafe(32),
        expires_at=utcnow() + timedelta(hours=settings.session_ttl_hours),
        user_agent=request.headers.get("user-agent", "")[:500],
    )
    db.add(session)
    audit(db, user, "session.created", "user", user.id)
    db.commit()
    response.set_cookie(
        "ctf_session",
        raw,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.session_ttl_hours * 3600,
        path="/",
    )
    response.headers["Cache-Control"] = "no-store"
    return {"user": UserOut.model_validate(user).model_dump(), "csrf_token": session.csrf_token}


def _registration_enabled(db: Session) -> bool:
    option = db.get(ApplicationSetting, "registration_enabled")
    return option.value.get("value", settings.registration_enabled) if option else settings.registration_enabled


def _consume_invite(db: Session, token: str | None) -> UserInvite | None:
    if not token:
        return None
    h = digest(token)
    # with_for_update() prevents two concurrent registrations from consuming the same token.
    invite = db.scalar(select(UserInvite).where(
        UserInvite.token_hash == h,
        UserInvite.accepted_at.is_(None),
        UserInvite.expires_at > utcnow(),
    ).with_for_update())
    if invite is None:
        return None
    # Mark consumed immediately under the row lock before the user flush.
    invite.accepted_at = utcnow()
    db.flush()
    return invite


def _fake_response(email: str, name: str, response: Response) -> dict:
    """Return a plausible 201 without disclosing e-mail existence.

    - The Argon2 hash computed for the real User object before the flush already
      equalises CPU cost, so no extra hash is done here (it would double the
      latency and become a timing oracle in the opposite direction).
    - Set-Cookie header is emitted with a random discardable token so the
      response shape is indistinguishable from a real registration (prevents
      Set-Cookie side-channel enumeration).
    """
    response.set_cookie(
        "ctf_session",
        secrets.token_urlsafe(48),
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=1,  # expires immediately; never stored server-side
        path="/",
    )
    return {"user": {"id": str(uuid.uuid4()), "email": email, "name": name, "is_admin": False},
            "csrf_token": secrets.token_urlsafe(32)}


def register(db: Session, data, request: Request, response: Response):
    open_registration = _registration_enabled(db)
    invite = _consume_invite(db, getattr(data, "invite_token", None))
    if not open_registration and invite is None:
        raise HTTPException(403, "Cadastro público desabilitado")
    email = str(data.email).lower()
    if invite and invite.email and invite.email.lower() != email:
        raise HTTPException(403, "Convite emitido para outro endereço")
    user = User(
        email=email, name=data.name, password_hash=password_hash.hash(data.password), is_admin=False, is_active=True
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        return _fake_response(email, data.name, response)
    if invite:
        invite.accepted_by = user.id
    audit(db, user, "user.registered", "user", user.id)
    return session_response(db, user, response, request)


def second_factor_ok(db: Session, user: User, code: str) -> bool:
    """Valida TOTP (anti-replay) ou consome um código de recuperação."""
    db.refresh(user, with_for_update=True)  # serializa logins simultâneos (anti-replay de passo e de código de recuperação)
    secret = totp.decrypt(user.totp_secret) if user.totp_secret else None
    if secret:
        step = totp.verify(secret, code, user.totp_last_step)
        if step is not None:
            user.totp_last_step = step
            db.commit()
            return True
    hashed = digest("recovery:" + code.strip().lower())
    codes = list(user.recovery_codes or [])
    if hashed in codes:
        codes.remove(hashed)
        user.recovery_codes = codes
        audit(db, user, "user.recovery_code_used", "user", user.id)
        db.commit()
        return True
    return False


def login(db: Session, data, request: Request, response: Response):
    email = str(data.email).lower()
    account_lockout_check(email)
    user = db.scalar(select(User).where(User.email == email))
    valid = verify_password(data.password, user.password_hash if user else None)
    success = bool(valid and user and user.is_active)
    if success and user is not None and user.totp_enabled:
        code = (getattr(data, "totp_code", None) or "").strip()
        if not code:
            raise HTTPException(401, {"code": "totp_required", "message": "Informe o código de verificação em duas etapas"})
        success = second_factor_ok(db, user, code)
    account_lockout_record(email, success)
    if not success or user is None:
        raise HTTPException(401, "Credenciais inválidas")
    return session_response(db, user, response, request)
