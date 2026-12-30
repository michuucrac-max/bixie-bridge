"""Platform-neutral role and channel payload converters for Python hosts."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from .permissions import translate_discord_permissions, translate_matador_permissions


DISCORD_TO_MATADOR_CHANNEL_KIND = {
    0: "text",
    2: "voice",
    4: "category",
    5: "announcement",
    13: "stage",
    15: "forum",
    16: "forum",
}
MATADOR_TO_DISCORD_CHANNEL_TYPE = {
    "text": 0,
    "voice": 2,
    "category": 4,
    "announcement": 5,
    "stage": 13,
    "forum": 15,
}


def _name(value: Any, fallback: str) -> str:
    return (str(value or "").strip() or fallback)[:100]


def _colour_hex(value: Any) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return f"#{value & 0xFFFFFF:06X}" if value else None
    text = str(value or "").strip().lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", text):
        return None
    return "#" + text.upper()


def _colour_integer(value: Any) -> int:
    colour = _colour_hex(value)
    return int(colour[1:], 16) if colour else 0


def discord_colour_to_matador(value: Any) -> str | None:
    """Convert Discord's decimal RGB role colour to Matador's hex format."""
    return _colour_hex(value)


def discord_role_to_matador(role: Mapping[str, Any]) -> dict[str, Any]:
    """Return a Matador role payload plus bridge-only source metadata."""
    if not isinstance(role, Mapping):
        raise TypeError("A Discord role mapping is required.")
    permissions = translate_discord_permissions(role.get("permissions", "0"))
    colour = _colour_hex(role.get("colour", role.get("color", 0)))
    payload = {
        "name": _name(role.get("name"), "Imported role"),
        "permissions": permissions["bitfield"],
        "hoist": bool(role.get("hoist")),
        "mentionable": bool(role.get("mentionable")),
    }
    if colour:
        payload["color"] = colour
    return {
        "payload": payload,
        "metadata": {
            "source_id": str(role.get("id") or ""),
            "source_position": int(role.get("position") or 0),
            "managed": bool(role.get("managed")),
            "unsupported_permissions": permissions["unsupported"],
        },
    }


def matador_role_to_discord(role: Mapping[str, Any]) -> dict[str, Any]:
    """Return a Discord role payload plus bridge-only source metadata."""
    if not isinstance(role, Mapping):
        raise TypeError("A Matador role mapping is required.")
    permissions = translate_matador_permissions(role.get("permissions", "0"))
    return {
        "payload": {
            "name": _name(role.get("name"), "Imported role"),
            "permissions": permissions["bitfield"],
            "color": _colour_integer(role.get("color", role.get("colour"))),
            "hoist": bool(role.get("hoist")),
            "mentionable": bool(role.get("mentionable")),
        },
        "metadata": {
            "source_id": str(role.get("id") or ""),
            "source_position": int(role.get("position") or 0),
            "unsupported_permissions": permissions["unsupported"],
        },
    }


def discord_channel_to_matador(
    channel: Mapping[str, Any], *, target_parent_id: str | None = None
) -> dict[str, Any]:
    """Convert a supported Discord channel kind; resolve parent IDs in the host."""
    if not isinstance(channel, Mapping):
        raise TypeError("A Discord channel mapping is required.")
    try:
        kind = DISCORD_TO_MATADOR_CHANNEL_KIND.get(int(channel.get("type")))
    except (TypeError, ValueError):
        kind = None
    warnings: list[str] = []
    if kind is None:
        warnings.append("unsupported_channel_type")
    if channel.get("topic"):
        warnings.append("channel_topic_not_in_create_payload")
    payload = None
    if kind:
        payload = {"name": _name(channel.get("name"), "imported-channel"), "kind": kind}
        if target_parent_id:
            payload["parent_id"] = str(target_parent_id)
    return {
        "payload": payload,
        "metadata": {
            "source_id": str(channel.get("id") or ""),
            "source_parent_id": str(channel.get("parent_id")) if channel.get("parent_id") else None,
            "source_position": int(channel.get("position") or 0),
            "warnings": warnings,
        },
    }


def matador_channel_to_discord(
    channel: Mapping[str, Any], *, target_parent_id: str | None = None
) -> dict[str, Any]:
    """Convert a supported Matador channel kind; resolve parent IDs in the host."""
    if not isinstance(channel, Mapping):
        raise TypeError("A Matador channel mapping is required.")
    kind = str(channel.get("kind", channel.get("type", ""))).strip().lower()
    channel_type = MATADOR_TO_DISCORD_CHANNEL_TYPE.get(kind)
    warnings: list[str] = []
    if channel_type is None:
        warnings.append("unsupported_channel_kind")
    payload = None
    if channel_type is not None:
        payload = {"name": _name(channel.get("name"), "imported-channel"), "type": channel_type}
        if target_parent_id:
            payload["parent"] = str(target_parent_id)
    return {
        "payload": payload,
        "metadata": {
            "source_id": str(channel.get("id") or ""),
            "source_parent_id": str(channel.get("parent_id")) if channel.get("parent_id") else None,
            "source_position": int(channel.get("position") or 0),
            "warnings": warnings,
        },
    }
