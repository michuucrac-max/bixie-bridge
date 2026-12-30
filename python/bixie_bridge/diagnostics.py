"""Credential-safe diagnostics helpers for Bixie Bridge hosts."""
from __future__ import annotations
from collections.abc import Iterable, Mapping
from datetime import datetime, timezone
from typing import Any

def create_diagnostic_report(*, platform: str = "unknown", connected: bool | None = None,
    servers: Iterable[Any] = (), channels: Iterable[Any] = (), queue: Any = None,
    counters: Mapping[str, Any] | None = None, capabilities: Iterable[str] = (),
    command_sync: Iterable[Mapping[str, Any]] = (), last_event: Any = None,
    last_log: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """Build a snapshot without serializing tokens or arbitrary message payloads."""
    server_items = list(servers.values()) if isinstance(servers, Mapping) else list(servers or ())
    channel_items = list(channels.values()) if isinstance(channels, Mapping) else list(channels or ())
    status = "connected" if connected is True else "disconnected" if connected is False else "unknown"
    queue_snapshot = queue.snapshot() if callable(getattr(queue, "snapshot", None)) else queue
    event_name = last_event.get("name") if isinstance(last_event, Mapping) else last_event
    event_at = last_event.get("at") if isinstance(last_event, Mapping) else None
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(), "platform": str(platform),
        "connection": {"status": status, "connected": connected is True},
        "servers": {"count": len(server_items), "items": [
            {"id": str(getattr(item, "id", None) or (item.get("id") if isinstance(item, Mapping) else "")),
             "name": getattr(item, "name", None) or (item.get("name") if isinstance(item, Mapping) else None)}
            for item in server_items]},
        "channels": {"count": len(channel_items)},
        "command_sync": [dict(item) for item in command_sync], "queue": queue_snapshot,
        "counters": dict(counters or {}), "capabilities": [str(item) for item in capabilities],
        "last_event": {"name": str(event_name), "at": event_at} if event_name else None,
        "last_log": {"at": (last_log or {}).get("at"), "level": (last_log or {}).get("level"),
                     "event": (last_log or {}).get("event")} if last_log else None,
        "security": {"credentials_included": False},
    }
