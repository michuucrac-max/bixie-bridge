"""discord.py-shaped import facade provided by Bixie Bridge.

Only the documented compatibility subset is implemented. Install the Matador
extra to use this facade with the Matador destination driver.
"""
from . import app_commands, ui
from bixie_bridge.discord_compat import (
    BridgeCompatibilityError,
    Client,
    Color,
    Colour,
    DiscordInteraction as Interaction,
    Embed,
    Guild,
    Intents,
    Message,
    Object,
    TextChannel,
    User,
)

__version__ = "0.2.0"

__all__ = [
    "app_commands",
    "ui",
    "BridgeCompatibilityError",
    "Client",
    "Color",
    "Colour",
    "Embed",
    "Guild",
    "Intents",
    "Interaction",
    "Message",
    "Object",
    "TextChannel",
    "User",
]
