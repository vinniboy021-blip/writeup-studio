# SPDX-License-Identifier: MIT
"""Explicit local administration, without credentials in command arguments."""

import argparse
import getpass
import sys

from email_validator import validate_email
from sqlalchemy import select, update

from app.db import SessionLocal, utcnow
from app.models import SessionModel, User
from app.security import audit, password_hash


def main():
    parser = argparse.ArgumentParser(description="Administração local do Writeup Studio")
    parser.add_argument("command", choices=["create-admin", "reset-password", "disable-user", "disable-2fa", "cleanup"])
    parser.add_argument("--email")
    parser.add_argument("--name", default="Administrador")
    parser.add_argument("--password-stdin", action="store_true", help="Ler senha de stdin para automação")
    args = parser.parse_args()
    if args.command == "cleanup":
        from app.maintenance import run_cleanup

        with SessionLocal() as db:
            print("Limpeza concluída:", run_cleanup(db))
        return
    if not args.email:
        parser.error("--email é obrigatório para este comando")
    email = validate_email(args.email, check_deliverability=False).normalized.lower()
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email))
        if args.command == "create-admin" and user:
            parser.error("Usuário já existe; promoção deve ser feita por um administrador autenticado")
        if args.command != "create-admin" and user is None:
            parser.error("Usuário não encontrado")
        active_user: User
        if args.command == "disable-2fa":
            assert user is not None
            user.totp_enabled, user.totp_secret, user.totp_last_step, user.recovery_codes = False, None, None, None
            active_user = user
        elif args.command == "disable-user":
            assert user is not None
            user.is_active = False
            active_user = user
        else:
            secret = (
                sys.stdin.readline().rstrip("\r\n")
                if args.password_stdin
                else getpass.getpass("Senha (mínimo 12 caracteres): ")
            )
            if not 12 <= len(secret) <= 128:
                parser.error("Senha deve ter de 12 a 128 caracteres")
            if args.command == "create-admin":
                active_user = User(
                    email=email, name=args.name, is_admin=True, is_active=True, password_hash=password_hash.hash(secret)
                )
                db.add(active_user)
                db.flush()
            else:
                assert user is not None
                user.password_hash = password_hash.hash(secret)
                active_user = user
        db.execute(update(SessionModel).where(SessionModel.user_id == active_user.id).values(revoked_at=utcnow()))
        audit(db, active_user, "admin.cli." + args.command, "user", active_user.id, {"via": "local-cli"})
        db.commit()
    print("Operação concluída. Nenhuma senha foi registrada.")


if __name__ == "__main__":
    main()
