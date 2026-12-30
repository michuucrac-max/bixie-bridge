"""Language-neutral Bixie Bridge v1 event envelope helpers."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4
from typing import Any, Mapping
import re

SPEC = "bixie-bridge"
VERSION = 1
PLATFORM_PATTERN = re.compile(r"^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$")


def is_platform_id(value: Any) -> bool:
    return isinstance(value, str) and len(value) <= 64 and bool(PLATFORM_PATTERN.fullmatch(value))
RESOURCE_TYPES = {"server", "role", "channel", "message", "member", "reaction"}
EVENT_TYPES = {
    "role.created", "role.updated", "role.deleted",
    "channel.created", "channel.updated", "channel.deleted",
    "message.created", "message.updated", "message.deleted",
    "server.created", "server.updated", "server.deleted",
    "member.joined", "member.updated", "member.left", "member.roles.updated",
    "reaction.added", "reaction.removed",
}


def _required_text(value: Any, field: str, maximum: int = 128) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > maximum:
        raise ValueError(f"{field} must be a non-empty string of at most {maximum} characters.")
    return value.strip()


def validate_envelope(value: Mapping[str, Any]) -> dict[str, Any]:
    if not isinstance(value, Mapping):
        raise ValueError("An event envelope must be a mapping.")
    if value.get("spec") != SPEC or value.get("version") != VERSION:
        raise ValueError("Unsupported Bixie Bridge protocol or version.")
    _required_text(value.get("event_id"), "event_id")
    if value.get("event_type") not in EVENT_TYPES:
        raise ValueError("event_type is not supported by protocol v1.")

    occurred_at = value.get("occurred_at")
    if not isinstance(occurred_at, str):
        raise ValueError("occurred_at must be a date-time string.")
    try:
        datetime.fromisoformat(occurred_at.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("occurred_at must be a valid date-time string.") from error

    source = value.get("source")
    if not isinstance(source, Mapping):
        raise ValueError("source must be a mapping.")
    if not is_platform_id(source.get("platform")):
        raise ValueError("source.platform must be discord or matador.")
    if source.get("resource_type") not in RESOURCE_TYPES:
        raise ValueError("source.resource_type is not supported.")
    for field in ("server_id", "resource_id"):
        _required_text(source.get(field), "source." + field)
    payload = value.get("payload")
    if not isinstance(payload, Mapping):
        raise ValueError("payload must be a mapping.")
    for optional in ("correlation_id", "causation_id"):
        if optional in value:
            _required_text(value[optional], optional)

    return dict(value)


def create_envelope(
    *,
    event_type: str,
    source: Mapping[str, Any],
    payload: Mapping[str, Any],
    event_id: str | None = None,
    occurred_at: str | None = None,
    correlation_id: str | None = None,
    causation_id: str | None = None,
) -> dict[str, Any]:
    timestamp = occurred_at or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    envelope: dict[str, Any] = {
        "spec": SPEC,
        "version": VERSION,
        "event_id": event_id or str(uuid4()),
        "event_type": event_type,
        "occurred_at": timestamp,
        "source": {
            "platform": source.get("platform"),
            "server_id": str(source.get("server_id", "")),
            "resource_type": source.get("resource_type"),
            "resource_id": str(source.get("resource_id", "")),
        },
        "payload": dict(payload),
    }
    if correlation_id:
        envelope["correlation_id"] = correlation_id
    if causation_id:
        envelope["causation_id"] = causation_id
    return validate_envelope(envelope)
