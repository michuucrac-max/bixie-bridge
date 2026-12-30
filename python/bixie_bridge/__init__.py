"""Python helpers for the Bixie Bridge protocol."""

from .protocol import create_envelope, validate_envelope
from .adapter import BridgeAdapter, EventDeduplicator
from .messages import discord_message_to_matador_cards, matador_message_to_discord_payload
from .permissions import (
    translate_discord_permissions,
    translate_matador_permissions,
)
from .translators import (
    discord_role_to_matador,
    matador_role_to_discord,
    discord_channel_to_matador,
    matador_channel_to_discord,
    discord_colour_to_matador,
)

__all__ = [
    "create_envelope",
    "BridgeAdapter",
    "EventDeduplicator",
    "discord_message_to_matador_cards",
    "matador_message_to_discord_payload",
    "validate_envelope",
    "translate_discord_permissions",
    "translate_matador_permissions",
    "discord_role_to_matador",
    "matador_role_to_discord",
    "discord_channel_to_matador",
    "matador_channel_to_discord",
    "discord_colour_to_matador",
]
