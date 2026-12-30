"""Cogs, prefix command decorators and extensions for the Python facade."""
from collections.abc import Callable
from typing import Any

from bixie_bridge.discord_compat import Bot, Command, Context
from discord.app_commands import AppCommandError, Command as AppCommand, CommandTree


class Cog:
    """Base class for grouping prefix commands and event listeners."""

    @property
    def qualified_name(self) -> str:
        return type(self).__name__

    async def cog_load(self) -> None:
        return None

    async def cog_unload(self) -> None:
        return None

    @classmethod
    def listener(cls, name: str | None = None):
        def decorate(function: Callable[..., Any]):
            event_name = name or function.__name__
            if not event_name.startswith("on_"):
                event_name = "on_" + event_name
            function.__bridge_listener_name__ = event_name
            return function
        return decorate


def command(
    name: str | None = None,
    *,
    aliases: tuple[str, ...] | list[str] = (),
    description: str | None = None,
    **unsupported: Any,
):
    if unsupported:
        raise AppCommandError(
            "Unsupported prefix-command decorator options: " + ", ".join(sorted(unsupported))
        )

    def decorate(function: Callable[..., Any]):
        function.__bridge_prefix_command__ = {
            "name": name,
            "aliases": tuple(aliases),
            "description": description,
        }
        return function
    return decorate


def is_owner():
    def check(function: Callable[..., Any]):
        raise AppCommandError("Command checks are not implemented by the current compatibility facade.")
    return check


def has_permissions(**permissions: Any):
    def check(function: Callable[..., Any]):
        raise AppCommandError("Permission checks are not implemented by the current compatibility facade.")
    return check


def check(predicate: Callable[..., Any]):
    def decorate(function: Callable[..., Any]):
        raise AppCommandError("Custom command checks are not implemented by the current compatibility facade.")
    return decorate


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
    "AppCommand", "AppCommandError", "Bot", "Cog", "Command", "CommandTree",
    "Context", "check", "command", "has_permissions", "is_owner",
    "when_mentioned", "when_mentioned_or"
]
