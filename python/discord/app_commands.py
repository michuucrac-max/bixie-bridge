"""Small discord.app_commands-compatible registration layer.

This module deliberately implements flat application commands only. Command
groups, context menus, autocomplete callbacks and permission decorators are
not silently emulated.
"""
from __future__ import annotations

import inspect
import types
import typing
from dataclasses import dataclass
from typing import Any, Callable, get_args, get_origin


class AppCommandError(RuntimeError):
    """Raised when an application command cannot be represented safely."""


@dataclass(frozen=True)
class Choice:
    name: str
    value: str | int | float

    def __post_init__(self) -> None:
        if not isinstance(self.name, str) or not self.name:
            raise TypeError("Choice.name must be a non-empty string.")
        if isinstance(self.value, bool) or not isinstance(self.value, (str, int, float)):
            raise TypeError("Choice.value must be a string, integer or float.")


class Command:
    def __init__(
        self,
        callback: Callable[..., Any],
        *,
        name: str | None = None,
        description: str | None = None,
    ) -> None:
        if not callable(callback):
            raise TypeError("Command callback must be callable.")
        self.callback = callback
        self.name = name or callback.__name__
        self.description = description or inspect.getdoc(callback) or ""
        if not self.name or len(self.name) > 32:
            raise ValueError("Application command names must contain 1–32 characters.")
        if not self.description or len(self.description) > 100:
            raise ValueError("Application command descriptions must contain 1–100 characters.")
        self._parameter_descriptions = dict(getattr(callback, "__bridge_descriptions__", {}))
        self._parameter_choices = dict(getattr(callback, "__bridge_choices__", {}))
        self._unsupported = tuple(getattr(callback, "__bridge_unsupported__", ()))

    def to_matador(self) -> dict[str, Any]:
        if self._unsupported:
            raise AppCommandError(
                "Unsupported discord.app_commands decorators: " + ", ".join(self._unsupported)
            )
        try:
            hints = typing.get_type_hints(self.callback)
        except (NameError, TypeError):
            hints = {}
        signature = inspect.signature(self.callback)
        parameters = list(signature.parameters.values())
        if not parameters:
            raise AppCommandError("A slash-command callback must accept an Interaction as its first parameter.")
        options = []
        for parameter in parameters[1:]:
            if parameter.kind in (inspect.Parameter.VAR_POSITIONAL, inspect.Parameter.VAR_KEYWORD):
                raise AppCommandError("Variadic slash-command parameters are not supported.")
            annotation = hints.get(parameter.name, parameter.annotation)
            kind, optional = _matador_kind(annotation)
            required = parameter.default is inspect.Parameter.empty and not optional
            option: dict[str, Any] = {
                "name": parameter.name,
                "about": self._parameter_descriptions.get(parameter.name, parameter.name.replace("_", " ")),
                "kind": kind,
                "required": required,
            }
            choices = self._parameter_choices.get(parameter.name)
            if choices is not None:
                option["choices"] = [
                    {"name": choice.name, "value": choice.value}
                    for choice in choices
                ]
            options.append(option)
        return {
            "name": self.name,
            "about": self.description,
            **({"options": options} if options else {}),
        }


def _matador_kind(annotation: Any) -> tuple[str, bool]:
    optional = False
    origin = get_origin(annotation)
    if origin is typing.Annotated:
        annotation = get_args(annotation)[0]
        origin = get_origin(annotation)
    if origin in (typing.Union, types.UnionType):
        args = get_args(annotation)
        non_none = tuple(item for item in args if item is not type(None))
        if len(non_none) == 1 and len(non_none) != len(args):
            annotation = non_none[0]
            optional = True
    annotation_name = annotation if isinstance(annotation, str) else getattr(annotation, "__name__", "")
    if annotation in (inspect.Parameter.empty, str) or annotation_name == "str":
        return "text", optional
    if annotation in (int, float) or annotation_name in {"int", "float"}:
        return "number", optional
    if annotation is bool or annotation_name == "bool":
        return "flag", optional
    raise AppCommandError(
        "Unsupported slash-command parameter type: " +
        (getattr(annotation, "__name__", None) or repr(annotation))
    )


def command(
    callback: Callable[..., Any] | None = None,
    *,
    name: str | None = None,
    description: str | None = None,
    **unsupported: Any,
):
    if unsupported:
        names = tuple(sorted(unsupported))
    else:
        names = ()

    def decorate(function: Callable[..., Any]) -> Command:
        item = Command(function, name=name, description=description)
        if names:
            item._unsupported = names
        return item

    return decorate(callback) if callback is not None else decorate


def describe(**descriptions: str):
    def decorate(function: Callable[..., Any]):
        current = dict(getattr(function, "__bridge_descriptions__", {}))
        current.update(descriptions)
        function.__bridge_descriptions__ = current
        return function
    return decorate


def choices(**values: list[Choice]):
    def decorate(function: Callable[..., Any]):
        current = dict(getattr(function, "__bridge_choices__", {}))
        for name, items in values.items():
            converted = [item if isinstance(item, Choice) else Choice(**item) for item in items]
            current[name] = converted
        function.__bridge_choices__ = current
        return function
    return decorate


def guild_only():
    def decorate(function: Callable[..., Any]):
        function.__bridge_unsupported__ = tuple(
            getattr(function, "__bridge_unsupported__", ())
        ) + ("guild_only",)
        return function
    return decorate


class CommandTree:
    def __init__(self, client: Any) -> None:
        self.client = client
        self._commands: dict[str, Command] = {}

    def command(
        self,
        *,
        name: str | None = None,
        description: str | None = None,
        **unsupported: Any,
    ):
        def decorate(callback: Callable[..., Any]) -> Command:
            item = command(
                callback,
                name=name,
                description=description,
                **unsupported,
            )
            self.add_command(item)
            return item
        return decorate

    def add_command(self, command_object: Command) -> None:
        if not isinstance(command_object, Command):
            raise TypeError("tree.add_command expects an app_commands.Command.")
        if command_object.name in self._commands:
            raise ValueError("Application command already exists: " + command_object.name)
        self._commands[command_object.name] = command_object

    def get_command(self, name: str) -> Command | None:
        return self._commands.get(name)

    async def sync(
        self, *, guild: Any = None,
        guilds: list[Any] | tuple[Any, ...] | set[Any] | None = None
    ) -> list[Command]:
        """Create missing commands in every discovered server by default.

        Pass ``guild`` or ``guilds`` to narrow the destination set. When no
        server list is configured, a call made during setup_hook is queued until
        Matador READY, when Bridge discovers every server the bot has joined.
        Newly joined servers receive the same command definitions automatically.
        Existing commands are never replaced or deleted.
        """
        return await self.client._sync_app_commands(self, guild=guild, guilds=guilds)

    def get_commands(self) -> list[Command]:
        return list(self._commands.values())


class AppCommandGroup:
    def __init__(self, *_: Any, **__: Any) -> None:
        raise AppCommandError(
            "discord.app_commands.Group is not implemented yet; use flat tree commands."
        )
