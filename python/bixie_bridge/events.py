"""Lifecycle event envelope helpers shared by Python host applications."""
from __future__ import annotations
from collections.abc import Mapping
from typing import Any
from .protocol import create_envelope

_PLATFORMS = {"discord", "matador"}
_SERVER_EVENTS = {"server.created", "server.updated", "server.deleted"}
_MEMBER_EVENTS = {"member.joined", "member.updated", "member.left", "member.roles.updated"}
_REACTION_EVENTS = {"reaction.added", "reaction.removed"}

def _event(platform: str, event_type: str, resource_type: str, server_id: Any,
           resource_id: Any, payload: Mapping[str, Any]) -> dict[str, Any]:
    if platform not in _PLATFORMS: raise ValueError("platform must be discord or matador.")
    return create_envelope(event_type=event_type,
        source={"platform": platform, "server_id": str(server_id or ""),
                "resource_type": resource_type, "resource_id": str(resource_id or "")},
        payload={**dict(payload), "resource_id": str(resource_id or "")})

def server_lifecycle_event(platform: str, event_type: str, server: Mapping[str, Any],
                           payload: Mapping[str, Any] | None = None) -> dict[str, Any]:
    if event_type not in _SERVER_EVENTS: raise ValueError("Unsupported server lifecycle event.")
    server_id = server.get("id")
    return _event(platform, event_type, "server", server_id, server_id,
                  {**dict(payload or {}), "server": dict(server)})

def member_lifecycle_event(platform: str, event_type: str, member: Mapping[str, Any],
                           server_id: str, payload: Mapping[str, Any] | None = None) -> dict[str, Any]:
    if event_type not in _MEMBER_EVENTS: raise ValueError("Unsupported member lifecycle event.")
    user = member.get("user") if isinstance(member.get("user"), Mapping) else {}
    member_id = user.get("id") or member.get("id") or member.get("user_id")
    return _event(platform, event_type, "member", server_id, member_id,
                  {**dict(payload or {}), "member": dict(member)})

def reaction_lifecycle_event(platform: str, event_type: str, reaction: Mapping[str, Any],
                             server_id: str, payload: Mapping[str, Any] | None = None) -> dict[str, Any]:
    if event_type not in _REACTION_EVENTS: raise ValueError("Unsupported reaction lifecycle event.")
    message = reaction.get("message") if isinstance(reaction.get("message"), Mapping) else {}
    user = reaction.get("user") if isinstance(reaction.get("user"), Mapping) else {}
    emoji = reaction.get("emoji", "")
    if isinstance(emoji, Mapping): emoji = emoji.get("name") or emoji.get("id") or ""
    message_id = reaction.get("message_id") or reaction.get("messageId") or message.get("id")
    user_id = reaction.get("user_id") or reaction.get("userId") or user.get("id") or ""
    reaction_id = reaction.get("id") or ":".join(str(x) for x in (message_id, user_id, emoji) if x)
    return _event(platform, event_type, "reaction", server_id, reaction_id, {
        **dict(payload or {}), "message_id": str(message_id) if message_id is not None else None,
        "user_id": str(user_id) if user_id else None, "emoji": str(emoji)})
