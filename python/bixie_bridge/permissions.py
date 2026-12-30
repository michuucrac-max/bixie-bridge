"""Permission bitfield conversion using the packaged shared JSON map."""

from __future__ import annotations

import json
from importlib.resources import files
from typing import Any


def _load_mappings() -> list[dict[str, Any]]:
    try:
        raw = files("bixie_bridge").joinpath("data", "permissions.v1.json").read_text(
            encoding="utf-8"
        )
        data = json.loads(raw)
    except (OSError, UnicodeError, json.JSONDecodeError, ModuleNotFoundError) as error:
        raise RuntimeError("Could not load the packaged Bixie Bridge permission map.") from error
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



def inspect_permissions(platform: str, value: Any) -> dict[str, Any]:
    """Inspect a permission bitfield already resolved by the native host."""
    if platform not in {"discord", "matador"}:
        raise ValueError("platform must be discord or matador.")
    mask = _parse_mask(value)
    source_field = "discordBit" if platform == "discord" else "matadorBit"
    name_field = "discordName" if platform == "discord" else "matadorName"
    names = {int(item[source_field]): str(item[name_field]) for item in _load_mappings()}
    granted: list[str] = []
    unsupported: list[str] = []
    bit = 0
    remaining = mask
    while remaining:
        if remaining & 1:
            name = names.get(bit)
            if name: granted.append(name)
            else: unsupported.append("BIT_" + str(bit))
        remaining >>= 1
        bit += 1
    return {"platform": platform, "bitfield": str(mask), "granted": granted, "unsupported": unsupported}


def evaluate_permissions(platform: str, actual_value: Any, required_value: Any) -> dict[str, Any]:
    """Compare effective bitfields supplied by the SDK; do not infer role hierarchy."""
    if platform not in {"discord", "matador"}:
        raise ValueError("platform must be discord or matador.")
    actual = _parse_mask(actual_value)
    required = _parse_mask(required_value)
    missing = required & ~actual
    return {
        "platform": platform, "allowed": (actual & required) == required,
        "actual": inspect_permissions(platform, actual),
        "required": inspect_permissions(platform, required),
        "missing": inspect_permissions(platform, missing),
        "note": "Compares supplied effective bitfields; it does not resolve platform role hierarchy or channel overwrites.",
    }
