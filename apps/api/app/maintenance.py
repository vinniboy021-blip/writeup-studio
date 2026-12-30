# SPDX-License-Identifier: MIT
"""Rotinas periódicas: expurgo de sessões/convites vencidos e retenção de evidências e exportações."""
from __future__ import annotations

import logging
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import utcnow
from app.models import (ApplicationSetting, Evidence, EvidenceVersion, Export, SessionModel, TeamInvite, UserInvite,
                        WriteupEvidence)
from app.modules.evidence.storage import delete_object

logger = logging.getLogger("ctf.maintenance")
SESSION_GRACE_DAYS = 7
INVITE_GRACE_DAYS = 30


def retention_days(db: Session) -> int:
    row = db.get(ApplicationSetting, "retention_days")
    value = row.value.get("value") if row else None
    return int(value) if isinstance(value, int) and value >= 1 else settings.retention_days


def _delete_objects(keys: list[str]) -> int:
    failed = 0
    for key in keys:
        try:
            delete_object(key)
        except Exception:
            failed += 1
            logger.warning("object_delete_failed")
    return failed


def run_cleanup(db: Session) -> dict[str, int]:
    now = utcnow()
    result: dict[str, int] = {}
    cutoff = now - timedelta(days=SESSION_GRACE_DAYS)
    result["sessions"] = db.execute(delete(SessionModel).where(
        (SessionModel.expires_at < cutoff) | (SessionModel.revoked_at < cutoff))).rowcount or 0  # type: ignore[attr-defined]
    invite_cutoff = now - timedelta(days=INVITE_GRACE_DAYS)
    result["team_invites"] = db.execute(delete(TeamInvite).where(TeamInvite.expires_at < invite_cutoff)).rowcount or 0  # type: ignore[attr-defined]
    result["user_invites"] = db.execute(delete(UserInvite).where(UserInvite.expires_at < invite_cutoff)).rowcount or 0  # type: ignore[attr-defined]
    db.commit()

    limit = now - timedelta(days=retention_days(db))
    # Exportações antigas: o arquivo é regenerável a partir do writeup.
    exports = db.scalars(select(Export).where(Export.updated_at < limit, Export.status.in_(["completed", "failed", "cancelled"]))).all()
    result["exports"] = len(exports)
    failed = _delete_objects([e.storage_key for e in exports if e.storage_key])
    for export in exports:
        db.delete(export)
    db.commit()

    # Evidências excluídas logicamente além da retenção (e sem vínculo com writeups).
    linked = select(WriteupEvidence.evidence_id)
    evidences = db.scalars(select(Evidence).where(Evidence.deleted_at.is_not(None), Evidence.deleted_at < limit,
                                                  Evidence.id.not_in(linked))).all()
    result["evidences"] = len(evidences)
    keys: list[str] = []
    for evidence in evidences:
        keys.append(evidence.storage_key)
        keys += list(db.scalars(select(EvidenceVersion.storage_key).where(EvidenceVersion.evidence_id == evidence.id)))
        db.delete(evidence)
    db.commit()
    failed += _delete_objects(list(dict.fromkeys(keys)))
    result["object_delete_failures"] = failed
    logger.info("cleanup %s", result)
    return result
