"""Initial commands extension compatible with common discord.py / Pycord bots."""
from collections.abc import Callable
from typing import Any

from bixie_bridge.discord_compat import Bot, Command, Context
from discord.app_commands import Command as AppCommand, CommandTree


def when_mentioned_or(*prefixes: str) -> Callable[[Bot, Any], tuple[str, ...]]:
    """Return a prefix resolver that accepts bot mentions and explicit prefixes."""
    def resolve(bot: Bot, _message: Any) -> tuple[str, ...]:
        mentions = ()
        if bot.user is not None:
            mentions = (f"<@{bot.user.id}> ", f"<@!{bot.user.id}> ")
        return (*mentions, *prefixes)
    return resolve


def when_mentioned(bot: Bot, message: Any) -> tuple[str, ...]:
    return when_mentioned_or()(bot, message)


__all__ = [
    "AppCommand", "AppCommandError", "Bot", "Command", "CommandTree",
    "Context", "when_mentioned", "when_mentioned_or"
]
from discord.app_commands import AppCommandError
