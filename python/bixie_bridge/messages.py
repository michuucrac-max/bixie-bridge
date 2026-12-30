"""Conservative message/card conversions shared by Python hosts."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any


def _text(value: Any, limit: int) -> str:
    return str(value or "")[:limit]


def _colour_hex(value: Any) -> str | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return f"#{value & 0xFFFFFF:06X}" if value else None
    raw = str(value or "").strip().lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", raw):
        return None
    return "#" + raw.upper()


def _attachments(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    result = []
    for item in value[:10]:
        if not isinstance(item, Mapping):
            continue
        descriptor: dict[str, Any] = {
            "filename": _text(item.get("filename") or item.get("name") or "attachment", 255),
            "content_type": _text(item.get("content_type") or item.get("contentType") or item.get("mime_type") or "application/octet-stream", 255).lower(),
        }
        if item.get("id") is not None:
            descriptor["id"] = str(item["id"])
        size = item.get("size")
        if isinstance(size, int) and not isinstance(size, bool) and size >= 0:
            descriptor["size"] = size
        url = item.get("url") or item.get("download_url")
        if isinstance(url, str):
            descriptor["url"] = url
        if isinstance(item.get("sha256"), str):
            descriptor["sha256"] = item["sha256"].lower()
        result.append(descriptor)
    return result


def discord_message_to_matador_cards(message: Mapping[str, Any]) -> dict[str, Any]:
    if not isinstance(message, Mapping):
        raise TypeError("A Discord message mapping is required.")
    cards: list[dict[str, Any]] = []
    warnings: list[str] = []
    content = _text(message.get("content"), 4000)
    author = message.get("author") if isinstance(message.get("author"), Mapping) else {}
    member = message.get("member") if isinstance(message.get("member"), Mapping) else {}
    if content.strip():
        cards.append({
            "title": _text(author.get("username") or member.get("display_name") or "Discord message", 256),
            "text": content,
        })

    embeds = message.get("embeds") if isinstance(message.get("embeds"), list) else []
    for index, embed_value in enumerate(embeds[:10]):
        embed = embed_value if isinstance(embed_value, Mapping) else {}
        fields_value = embed.get("fields") if isinstance(embed.get("fields"), list) else []
        fields = [
            {"name": _text(field.get("name") or "Field", 256), "value": _text(field.get("value") or " ", 1000)}
            for field in fields_value[:25] if isinstance(field, Mapping)
        ]
        if len(fields_value) > 25:
            warnings.append("embed_fields_truncated")
        embed_author = embed.get("author") if isinstance(embed.get("author"), Mapping) else {}
        embed_footer = embed.get("footer") if isinstance(embed.get("footer"), Mapping) else {}
        if embed.get("image") or embed.get("thumbnail") or embed.get("video") or embed_author.get("icon_url") or embed_footer.get("icon_url"):
            warnings.append("discord_embed_media_not_supported_in_matador_card")
        if embed.get("url") or embed_author.get("url") or embed_footer.get("text") or embed.get("timestamp"):
            warnings.append("discord_embed_metadata_not_supported_in_matador_card")
        card: dict[str, Any] = {
            "title": _text(embed.get("title") or f"Discord embed {index + 1}", 256)
        }
        description = _text(embed.get("description"), 4000)
        colour = _colour_hex(embed.get("color", embed.get("colour")))
        if description:
            card["text"] = description
        if colour:
            card["color"] = colour
        if fields:
            card["fields"] = fields
        cards.append(card)
    if len(embeds) > 10:
        warnings.append("message_embeds_truncated")
    attachments = _attachments(message.get("attachments"))
    if len(message.get("attachments") or []) > 10:
        warnings.append("message_attachments_truncated")
    if message.get("stickers"):
        warnings.append("discord_stickers_not_copied")
    if not cards:
        warnings.append("empty_or_non_text_message")
    return {
        "cards": cards,
        **({"attachments": attachments} if attachments else {}),
        "metadata": {
            "source_id": str(message.get("id") or ""),
            "source_channel_id": str(message.get("channel_id") or message.get("channelId") or ""),
            "source_author_id": str(author.get("id") or ""),
            "warnings": list(dict.fromkeys(warnings)),
        },
    }


def matador_message_to_discord_payload(message: Mapping[str, Any]) -> dict[str, Any]:
    if not isinstance(message, Mapping):
        raise TypeError("A Matador message mapping is required.")
    cards_value = message.get("cards") if isinstance(message.get("cards"), list) else []
    embeds: list[dict[str, Any]] = []
    for card_value in cards_value[:10]:
        card = card_value if isinstance(card_value, Mapping) else {}
        embed: dict[str, Any] = {}
        title = _text(card.get("title"), 256)
        description = _text(card.get("text", card.get("description")), 4096)
        if title:
            embed["title"] = title
        if description:
            embed["description"] = description
        colour = _colour_hex(card.get("color", card.get("colour")))
        if colour:
            embed["color"] = int(colour[1:], 16)
        if isinstance(card.get("fields"), list):
            embed["fields"] = [
                {
                    "name": _text(field.get("name") or "Field", 256),
                    "value": _text(field.get("value") or " ", 1024),
                    "inline": False,
                }
                for field in card["fields"][:25] if isinstance(field, Mapping)
            ]
        if embed:
            embeds.append(embed)
    content = _text(message.get("content") or message.get("text"), 2000)
    warnings: list[str] = []
    if len(cards_value) > 10:
        warnings.append("matador_cards_truncated")
    attachments = _attachments(message.get("attachments"))
    if message.get("components"):
        warnings.append("matador_components_not_mapped")
    if not content and not embeds:
        warnings.append("empty_or_non_text_message")
    return {
        "payload": {
            **({"content": content} if content else {}),
            **({"embeds": embeds} if embeds else {}),
        },
        **({"attachments": attachments} if attachments else {}),
        "metadata": {
            "source_id": str(message.get("id") or ""),
            "source_channel_id": str(message.get("channel_id") or message.get("channelId") or ""),
            "source_author_id": str(message.get("author_id") or ""),
            "warnings": warnings,
        },
    }
