# SPDX-License-Identifier: MIT
"""Consultas paginadas e atualização condicional compartilhadas pelo módulo."""

import base64
import json
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select, update


def paginated(db, statement, page=1, page_size=25):
    total = db.scalar(select(func.count()).select_from(statement.order_by(None).subquery())) or 0
    rows = db.scalars(statement.offset((page - 1) * page_size).limit(page_size)).all()
    return rows, total


def encode_cursor(created_at, row_id: str) -> str:
    payload = json.dumps({"t": created_at.isoformat(), "id": row_id}, separators=(",", ":"))
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, str]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded))
        moment = datetime.fromisoformat(payload["t"])
        if moment.tzinfo is None or not isinstance(payload["id"], str):
            raise ValueError("cursor inválido")
        return moment, payload["id"]
    except Exception as exc:
        raise HTTPException(422, "Cursor de paginação inválido") from exc


def paginated_cursor(db, statement, model, page_size=25, cursor: str | None = None):
    """Stable cursor-based pagination ordered by (created_at DESC, id DESC).

    Returns (rows, next_cursor). next_cursor is None when no further page exists.
    Compatible with offset pagination — callers choose which path to use.
    """
    stmt = statement.order_by(model.created_at.desc(), model.id.desc())
    if cursor:
        t, row_id = decode_cursor(cursor)
        stmt = stmt.where(
            or_(
                model.created_at < t,
                and_(model.created_at == t, model.id < row_id),
            )
        )
    rows = db.scalars(stmt.limit(page_size + 1)).all()
    has_more = len(rows) > page_size
    rows = rows[:page_size]
    next_cursor = encode_cursor(rows[-1].created_at, rows[-1].id) if has_more and rows else None
    return rows, next_cursor


def atomic_update(db, model, resource_id, expected_version, values):
    result = db.execute(
        update(model)
        .where(model.id == resource_id, model.version == expected_version, model.deleted_at.is_(None))
        .values(**values, version=expected_version + 1)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "O recurso foi alterado. Recarregue antes de salvar.")
    db.expire_all()
    return db.get(model, resource_id)
