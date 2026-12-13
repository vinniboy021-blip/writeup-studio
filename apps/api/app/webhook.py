# SPDX-License-Identifier: MIT
"""Fire-and-forget outbound webhooks signed with HMAC-SHA256."""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import threading
from datetime import datetime, timezone

from app.config import settings

logger = logging.getLogger("ctf.webhook")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sign(body: bytes) -> str:
    return "sha256=" + hmac.new(settings.webhook_secret.encode(), body, hashlib.sha256).hexdigest()


def _send(event: str, payload: dict) -> None:
    if not settings.webhook_url:
        return
    import urllib.request
    body = json.dumps({"event": event, "timestamp": _now_iso(), "payload": payload},
                      default=str).encode()
    req = urllib.request.Request(
        settings.webhook_url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "X-CTF-Event": event,
            **({"X-CTF-Signature": _sign(body)} if settings.webhook_secret else {}),
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            logger.info(json.dumps({"event": "webhook.sent", "hook_event": event, "status": resp.status}))
    except Exception as exc:
        logger.warning(json.dumps({"event": "webhook.failed", "hook_event": event, "error": str(exc)}))


def emit(event: str, payload: dict) -> None:
    """Dispatch webhook in a daemon thread — never blocks the request."""
    if not settings.webhook_url:
        return
    thread = threading.Thread(target=_send, args=(event, payload), daemon=True)
    thread.start()
