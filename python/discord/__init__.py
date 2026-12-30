"""discord.py-shaped import facade provided by Bixie Bridge.

Only the documented compatibility subset is implemented. Install the Matador
extra to use this facade with the Matador destination driver.
"""
from bixie_bridge.discord_compat import (
    BridgeCompatibilityError,
    Client,
    Color,
    Colour,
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
    "BridgeCompatibilityError",
    "Client",
    "Color",
    "Colour",
    "Embed",
    "Guild",
    "Intents",
    "Message",
    "Object",
    "TextChannel",
    "User",
]
