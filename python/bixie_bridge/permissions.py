"""Permission bitfield conversion using the shared protocol JSON map."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any


def _mapping_path() -> Path:
    configured = os.environ.get("BIXIE_BRIDGE_PERMISSION_MAP", "").strip()
    if configured:
        return Path(configured).expanduser()
    root = Path(__file__).resolve().parents[2]
    return root / "protocol" / "v1" / "permissions.json"


def _load_mappings() -> list[dict[str, Any]]:
    path = _mapping_path()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise RuntimeError(
            "Could not load the canonical Bixie Bridge permission map at " + str(path)
        ) from error
    mappings = data.get("discordToMatador")
    if data.get("version") != 1 or not isinstance(mappings, list):
        raise RuntimeError("The Bixie Bridge permission map has an unsupported format.")
    return mappings


def _parse_mask(value: Any) -> int:
    if isinstance(value, bool):
        raise TypeError("A permission bitfield cannot be a boolean.")
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, str) and value.strip().isdigit():
        parsed = int(value.strip())
    else:
        raise TypeError("A permission bitfield must be a non-negative decimal integer or string.")
    if parsed < 0:
        raise TypeError("A permission bitfield cannot be negative.")
    return parsed


def _translate(value: Any, source_field: str, target_field: str, name_field: str) -> dict[str, Any]:
    mask = _parse_mask(value)
    mappings = _load_mappings()
    by_bit = {int(item[source_field]): item for item in mappings}
    translated: list[str] = []
    unsupported: list[str] = []
    target = 0
    bit = 0
    remaining = mask
    while remaining:
        if remaining & 1:
            item = by_bit.get(bit)
            if item:
                target |= 1 << int(item[target_field])
                translated.append(str(item[name_field]))
            else:
                unsupported.append("BIT_" + str(bit))
        remaining >>= 1
        bit += 1
    return {
        "bitfield": str(target),
        "translated": translated,
        "unsupported": unsupported,
    }


def translate_discord_permissions(value: Any) -> dict[str, Any]:
    return _translate(value, "discordBit", "matadorBit", "matadorName")


def translate_matador_permissions(value: Any) -> dict[str, Any]:
    return _translate(value, "matadorBit", "discordBit", "discordName")
