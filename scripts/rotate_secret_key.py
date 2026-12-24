#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Prepara a rotação de SECRET_KEY (PostgreSQL).

Tokens de sessão, convites e tickets são guardados como HMAC(SECRET_KEY, token);
não existe como recalcular esses hashes sem o token original. Trocar a chave
invalida todos eles. Este script apenas deixa o banco consistente com isso:
revoga as sessões ativas e expira convites pendentes (admins precisam reemitir).

Uso (com a aplicação parada ou em baixo tráfego):
    DATABASE_URL=<url> python scripts/rotate_secret_key.py
Depois atualize SECRET_KEY no gerenciador de segredos e reinicie os contêineres.
"""
from __future__ import annotations

import os
import sys

from sqlalchemy import create_engine, text

url = os.environ.get("DATABASE_URL", "")
if not url.startswith(("postgresql://", "postgresql+psycopg://")):
    sys.exit("Defina DATABASE_URL apontando para PostgreSQL.")

with create_engine(url).begin() as conn:
    sessions = conn.execute(text("UPDATE sessions SET revoked_at = NOW() WHERE revoked_at IS NULL")).rowcount
    team = conn.execute(text(
        "UPDATE team_invites SET expires_at = NOW() WHERE accepted_at IS NULL AND expires_at > NOW()")).rowcount
    user = conn.execute(text(
        "UPDATE user_invites SET expires_at = NOW() WHERE accepted_at IS NULL AND expires_at > NOW()")).rowcount

print(f"Sessões revogadas: {sessions}; convites de equipe expirados: {team}; convites de usuário expirados: {user}.")
print("Atualize SECRET_KEY e reinicie a API e o worker; todos precisarão entrar novamente.")
