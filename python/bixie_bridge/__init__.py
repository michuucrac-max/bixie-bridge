"""Python helpers for the Bixie Bridge protocol."""

from .protocol import create_envelope, validate_envelope
from .task_queue import KeyedTaskQueue
from .diagnostics import create_diagnostic_report
from .events import server_lifecycle_event, member_lifecycle_event, reaction_lifecycle_event
from .discord_compat import (
    Bot as DiscordBot,
    Client as DiscordClient,
    Embed as DiscordEmbed,
    Intents as DiscordIntents,
    BridgeCompatibilityError,
    configure_logging,
)
from .adapter import BridgeAdapter, EventDeduplicator
from .universal import AttachmentTransferError, AttachmentTransferManager, create_universal_bridge, create_bridge_config, install_bridge_scaffold
from .messages import discord_message_to_matador_cards, matador_message_to_discord_payload
from .permissions import (
    translate_discord_permissions,
    translate_matador_permissions,
    inspect_permissions,
    evaluate_permissions,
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
    "KeyedTaskQueue",
    "create_diagnostic_report",
    "server_lifecycle_event",
    "member_lifecycle_event",
    "reaction_lifecycle_event",
    "DiscordBot",
    "DiscordClient",
    "DiscordEmbed",
    "DiscordIntents",
    "BridgeCompatibilityError",
    "configure_logging",
    "BridgeAdapter",
    "EventDeduplicator",
    "AttachmentTransferError",
    "AttachmentTransferManager",
    "create_universal_bridge",
    "create_bridge_config",
    "install_bridge_scaffold",
    "discord_message_to_matador_cards",
    "matador_message_to_discord_payload",
    "validate_envelope",
    "translate_discord_permissions",
    "translate_matador_permissions",
    "inspect_permissions",
    "evaluate_permissions",
    "discord_role_to_matador",
    "matador_role_to_discord",
    "discord_channel_to_matador",
    "matador_channel_to_discord",
    "discord_colour_to_matador",
]
