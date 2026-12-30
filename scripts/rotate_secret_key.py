#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Prepara a rotação de SECRET_KEY (PostgreSQL).

Tokens de sessão, convites e tickets são guardados como HMAC(SECRET_KEY, token);
não existe como recalcular esses hashes sem o token original. Trocar a chave
invalida todos eles. Este script apenas deixa o banco consistente com isso:
revoga as sessões ativas e expira convites pendentes (admins precisam reemitir).

Segredos TOTP (2FA) são cifrados com chave derivada de SECRET_KEY: se houver usuários com 2FA,
informe OLD_SECRET_KEY e NEW_SECRET_KEY e o script re-cifra os segredos. Códigos de recuperação
são HMAC e não podem ser migrados: os usuários precisarão gerar novos.

Uso (com a aplicação parada ou em baixo tráfego):
    DATABASE_URL=<url> [OLD_SECRET_KEY=<antiga> NEW_SECRET_KEY=<nova>] python scripts/rotate_secret_key.py
Depois atualize SECRET_KEY no gerenciador de segredos e reinicie os contêineres.
"""
from __future__ import annotations

import os
import sys

from sqlalchemy import create_engine, text

url = os.environ.get("DATABASE_URL", "")
if not url.startswith(("postgresql://", "postgresql+psycopg://")):
    sys.exit("Defina DATABASE_URL apontando para PostgreSQL.")


def fernet(key: str):
    import base64
    import hashlib

    from cryptography.fernet import Fernet

    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(("totp:" + key).encode()).digest()))


old_key, new_key = os.environ.get("OLD_SECRET_KEY", ""), os.environ.get("NEW_SECRET_KEY", "")
reencrypted = 0
with create_engine(url).begin() as conn:
    rows = conn.execute(text("SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL")).fetchall()
    if rows and not (old_key and new_key and old_key != new_key):
        sys.exit(f"{len(rows)} usuário(s) com 2FA: informe OLD_SECRET_KEY e NEW_SECRET_KEY (diferentes).")
    for user_id, secret in rows:
        plain = fernet(old_key).decrypt(secret.encode()).decode()
        conn.execute(text("UPDATE users SET totp_secret = :s, recovery_codes = NULL WHERE id = :i"),
                     {"s": fernet(new_key).encrypt(plain.encode()).decode(), "i": user_id})
        reencrypted += 1
    sessions = conn.execute(text("UPDATE sessions SET revoked_at = NOW() WHERE revoked_at IS NULL")).rowcount
    team = conn.execute(text(
        "UPDATE team_invites SET expires_at = NOW() WHERE accepted_at IS NULL AND expires_at > NOW()")).rowcount
    user = conn.execute(text(
        "UPDATE user_invites SET expires_at = NOW() WHERE accepted_at IS NULL AND expires_at > NOW()")).rowcount

print(f"Segredos 2FA re-cifrados: {reencrypted} (códigos de recuperação invalidados).")
print(f"Sessões revogadas: {sessions}; convites de equipe expirados: {team}; convites de usuário expirados: {user}.")
print("Atualize SECRET_KEY e reinicie a API e o worker; todos precisarão entrar novamente.")
