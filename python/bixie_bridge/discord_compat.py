"""Initial discord.py / Pycord-style compatibility layer for Bixie Bridge.

This is an intentionally small source facade. It currently supports basic client
lifecycle, ready/message events, prefix commands, text replies and simple embeds.
It does not claim full discord.py or Pycord compatibility.
credits to nachikiu and ellie — contributor attribution, not a runtime dependency.
"""
from __future__ import annotations

import asyncio
import importlib
import inspect
import logging
import os
import shlex
import sys
from collections import defaultdict
from typing import Any, Callable


LOGGER = logging.getLogger("bixie_bridge")


def configure_logging(level: str | int | None = None, stream: Any = None) -> logging.Logger:
    """Configure Bridge's dedicated logger without changing the root logger."""
    configured = level if level is not None else os.environ.get("BIXIE_BRIDGE_LOG_LEVEL", "INFO")
    if isinstance(configured, str):
        configured = getattr(logging, configured.upper(), None)
        if not isinstance(configured, int):
            raise ValueError("BIXIE_BRIDGE_LOG_LEVEL must be DEBUG, INFO, WARNING, ERROR or CRITICAL.")
    LOGGER.setLevel(configured)
    if stream is not None:
        for handler in list(LOGGER.handlers):
            LOGGER.removeHandler(handler)
    if not LOGGER.handlers:
        handler = logging.StreamHandler(stream or sys.stderr)
        handler.setFormatter(logging.Formatter(
            "%(asctime)s %(levelname)s [Bixie Bridge] %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        ))
        LOGGER.addHandler(handler)
    LOGGER.propagate = False
    return LOGGER


class BridgeCompatibilityError(RuntimeError):
    """Raised when source-SDK behavior has no safe destination equivalent."""


class Intents:
    """Compatibility container for common discord.py intent names.

    Matador's current bot SDK does not expose Discord's intent bitset. This
    object keeps source code imports working; it does not enable extra events.
    """

    _NAMES = (
        "guilds", "members", "moderation", "emojis_and_stickers",
        "integrations", "webhooks", "invites", "voice_states",
        "presences", "messages", "reactions", "typing",
        "dm_messages", "dm_reactions", "dm_typing", "message_content",
        "guild_scheduled_events", "auto_moderation"
    )

    def __init__(self, **values: bool) -> None:
        for name in self._NAMES:
            setattr(self, name, bool(values.get(name, False)))

    @classmethod
    def none(cls) -> "Intents":
        return cls()

    @classmethod
    def all(cls) -> "Intents":
        return cls(**{name: True for name in cls._NAMES})

    @classmethod
    def default(cls) -> "Intents":
        return cls(guilds=True, messages=True, reactions=True, dm_messages=True)

    @classmethod
    def message_content_intent(cls) -> "Intents":
        return cls.default()

    def copy(self) -> "Intents":
        return type(self)(**{name: getattr(self, name) for name in self._NAMES})


class Colour:
    def __init__(self, value: int = 0) -> None:
        self.value = int(value) & 0xFFFFFF

    def __int__(self) -> int:
        return self.value

    @classmethod
    def from_rgb(cls, red: int, green: int, blue: int) -> "Colour":
        return cls((int(red) << 16) | (int(green) << 8) | int(blue))

    @classmethod
    def from_str(cls, value: str) -> "Colour":
        return cls(int(value.strip().lstrip("#"), 16))

    @classmethod
    def default(cls) -> "Colour":
        return cls(0)


Color = Colour


class Embed:
    def __init__(
        self, *, title: str | None = None, description: str | None = None,
        colour: Colour | int | None = None, color: Colour | int | None = None,
        url: str | None = None, **kwargs: Any
    ) -> None:
        if kwargs:
            raise BridgeCompatibilityError("Unsupported Embed options: " + ", ".join(sorted(kwargs)))
        self.title = title
        self.description = description
        selected = colour if colour is not None else color
        self.colour = selected if isinstance(selected, Colour) else Colour(selected or 0)
        self.url = url
        self.fields: list[dict[str, Any]] = []
        self.footer: dict[str, Any] = {}
        self.author: dict[str, Any] = {}
        self.timestamp: Any = None

    def add_field(self, *, name: str, value: Any, inline: bool = True) -> "Embed":
        self.fields.append({"name": str(name), "value": str(value), "inline": bool(inline)})
        return self

    def set_footer(self, *, text: str | None = None, **kwargs: Any) -> "Embed":
        self.footer = {"text": text, **kwargs}
        return self

    def set_author(self, *, name: str, **kwargs: Any) -> "Embed":
        self.author = {"name": name, **kwargs}
        return self

    def to_matador_card(self) -> dict[str, Any]:
        card: dict[str, Any] = {}
        if self.title is not None:
            card["title"] = str(self.title)
        if self.description is not None:
            card["text"] = str(self.description)
        if self.colour.value:
            card["color"] = "#{:06x}".format(self.colour.value)
        if self.fields:
            card["fields"] = [
                {"name": field["name"], "value": field["value"]}
                for field in self.fields
            ]
        # Fields with no known Matador equivalent are kept visible as warnings,
        # rather than silently inventing an approximation.
        unsupported = []
        if self.url:
            unsupported.append("embed.url")
        if self.footer:
            unsupported.append("embed.footer")
        if self.author:
            unsupported.append("embed.author")
        if self.timestamp:
            unsupported.append("embed.timestamp")
        if unsupported:
            raise BridgeCompatibilityError(
                "Matador cards cannot preserve: " + ", ".join(unsupported)
            )
        return card


class Object:
    def __init__(self, id: str | int) -> None:
        self.id = str(id)


class _Entity:
    def __init__(self, data: dict[str, Any] | None = None) -> None:
        self._data = dict(data or {})
        self.id = str(self._data.get("id", ""))

    def __getattr__(self, name: str) -> Any:
        try:
            return self._data[name]
        except KeyError as error:
            raise AttributeError(name) from error


class User(_Entity):
    @property
    def name(self) -> str:
        return str(self._data.get("name") or self._data.get("username") or "")

    @property
    def display_name(self) -> str:
        return str(self._data.get("display_name") or self.name)

    @property
    def mention(self) -> str:
        return "<@{}>".format(self.id)


class Guild(_Entity):
    def __init__(self, bot: "Client", data: dict[str, Any] | None = None) -> None:
        super().__init__(data)
        self._bot = bot
        self.name = str(self._data.get("name") or "")

    def get_channel(self, channel_id: str | int) -> "TextChannel | None":
        return self._bot.get_channel(channel_id)


class TextChannel(_Entity):
    def __init__(
        self, bot: "Client", data: dict[str, Any] | None = None,
        channel_id: str | int | None = None
    ) -> None:
        super().__init__(data)
        if channel_id is not None:
            self.id = str(channel_id)
        self._bot = bot
        self.name = str(self._data.get("name") or "")

    async def send(
        self, content: str | None = None, *, embed: Embed | None = None,
        embeds: list[Embed] | None = None, **kwargs: Any
    ) -> "Message":
        return await self._bot._send(self.id, content, embed=embed, embeds=embeds, **kwargs)


class Message(_Entity):
    def __init__(self, bot: "Client", data: dict[str, Any]) -> None:
        super().__init__(data)
        self._bot = bot
        self.content = str(data.get("content") or "")
        raw_channel = data.get("channel")
        channel_id = data.get("channel_id") or (
            raw_channel.get("id") if isinstance(raw_channel, dict) else raw_channel
        )
        self.channel_id = str(channel_id or "")
        self.author = User(data.get("author") or {})
        self.channel = bot.get_channel(self.channel_id) or TextChannel(bot, channel_id=self.channel_id)
        server_id = data.get("server_id") or data.get("guild_id")
        raw_server = bot._server_data(server_id) if server_id else None
        self.guild = Guild(bot, raw_server) if raw_server else None

    async def reply(
        self, content: str | None = None, *, embed: Embed | None = None,
        embeds: list[Embed] | None = None, **kwargs: Any
    ) -> "Message":
        return await self._bot._send(
            self.channel_id, content, embed=embed, embeds=embeds,
            reply_to=self.id, **kwargs
        )

    async def edit(
        self, content: str | None = None, *, embed: Embed | None = None,
        embeds: list[Embed] | None = None, **kwargs: Any
    ) -> "Message":
        native = self._bot._require_native()
        payload = self._bot._message_fields(content, embed=embed, embeds=embeds, **kwargs)
        result = await native.messages.edit(self.channel_id, self.id, **payload)
        return Message(self._bot, dict(result))

    async def delete(self) -> Any:
        return await self._bot._require_native().messages.delete(self.channel_id, self.id)


class Context:
    def __init__(self, bot: "Bot", message: Message, prefix: str, command: "Command") -> None:
        self.bot = bot
        self.message = message
        self.prefix = prefix
        self.command = command
        self.author = message.author
        self.user = message.author
        self.channel = message.channel
        self.guild = message.guild
        self.invoked_with = command.name

    async def send(self, content: str | None = None, **kwargs: Any) -> Message:
        return await self.channel.send(content, **kwargs)

    async def reply(self, content: str | None = None, **kwargs: Any) -> Message:
        return await self.message.reply(content, **kwargs)


class Command:
    def __init__(
        self, callback: Callable[..., Any], *, name: str,
        aliases: tuple[str, ...] = (), description: str | None = None
    ) -> None:
        self.callback = callback
        self.name = name
        self.aliases = aliases
        self.description = description or inspect.getdoc(callback) or ""



class InteractionResponse:
    def __init__(self, interaction: "DiscordInteraction") -> None:
        self._interaction = interaction
        self._done = False

    def is_done(self) -> bool:
        return self._done

    async def send_message(
        self, content: str | None = None, *,
        embed: Embed | None = None, embeds: list[Embed] | None = None,
        ephemeral: bool = False, **kwargs: Any
    ) -> Any:
        if self._done:
            raise BridgeCompatibilityError("An interaction can only receive one initial response.")
        fields = self._interaction.client._message_fields(
            content, embed=embed, embeds=embeds, **kwargs
        )
        if ephemeral:
            fields["private"] = True
        result = await self._interaction.native.reply(**fields)
        self._done = True
        return result

    async def defer(self, *, ephemeral: bool = False, thinking: bool = True) -> Any:
        if self._done:
            raise BridgeCompatibilityError("This interaction has already been acknowledged.")
        fields = {"private": True} if ephemeral else {}
        result = await self._interaction.native.wait(**fields)
        self._done = True
        return result

    async def edit_message(
        self, content: str | None = None, *,
        embed: Embed | None = None, embeds: list[Embed] | None = None,
        **kwargs: Any
    ) -> Any:
        if self._done:
            raise BridgeCompatibilityError("This interaction has already been acknowledged.")
        fields = self._interaction.client._message_fields(
            content, embed=embed, embeds=embeds, **kwargs
        )
        result = await self._interaction.native.update(**fields)
        self._done = True
        return result

    async def send_modal(self, *_: Any, **__: Any) -> None:
        raise BridgeCompatibilityError("Modal responses are not implemented by the Matador adapter.")


class InteractionFollowup:
    def __init__(self, interaction: "DiscordInteraction") -> None:
        self._interaction = interaction

    async def send(
        self, content: str | None = None, *,
        embed: Embed | None = None, embeds: list[Embed] | None = None,
        ephemeral: bool = False, **kwargs: Any
    ) -> Message:
        if ephemeral:
            raise BridgeCompatibilityError(
                "Ephemeral follow-up messages have no verified Matador equivalent."
            )
        channel_id = self._interaction.channel_id
        if not channel_id:
            raise BridgeCompatibilityError("This interaction has no destination channel.")
        return await self._interaction.client._send(
            channel_id, content, embed=embed, embeds=embeds, **kwargs
        )


class DiscordInteraction:
    """Discord-shaped view over one Matador command interaction."""

    def __init__(self, client: "Client", native: Any) -> None:
        self.client = client
        self.native = native
        self.id = str(getattr(native, "id", ""))
        self.token = str(getattr(native, "token", ""))
        self.data = getattr(native, "data", {})
        self.command_name = str(getattr(native, "name", ""))
        raw_user = getattr(native, "user", None) or {}
        self.user = User(raw_user)
        self.guild_id = getattr(native, "server_id", None)
        self.channel_id = getattr(native, "channel_id", None)
        self.values = list(getattr(native, "values", []) or [])
        raw_message = getattr(native, "message", None)
        self.message = Message(client, dict(raw_message)) if isinstance(raw_message, dict) else None
        self.guild = client.get_guild(self.guild_id) if self.guild_id else None
        self.channel = (
            client.get_channel(self.channel_id) or
            TextChannel(client, channel_id=self.channel_id)
        ) if self.channel_id else None
        self.response = InteractionResponse(self)
        self.followup = InteractionFollowup(self)

    async def edit_original_response(self, content: str | None = None, **kwargs: Any) -> Any:
        fields = self.client._message_fields(content, **kwargs)
        return await self.native.edit(**fields)

    async def delete_original_response(self) -> Any:
        return await self.native.delete()

    async def original_response(self) -> Message | None:
        return None

class Client:
    def __init__(
        self, *, intents: Intents | None = None, test_server: str | None = None,
        test_servers: list[str] | tuple[str, ...] | set[str] | None = None,
        shard: tuple[int, int] | None = None,
        log_level: str | int | None = None,
        log_stream: Any = None,
        command_sync_retries: int = 3,
        _native_factory: Callable[..., Any] | None = None, **options: Any
    ) -> None:
        if options:
            unsupported = ", ".join(sorted(options))
            raise BridgeCompatibilityError("Unsupported Client options: " + unsupported)
        self.logger = configure_logging(log_level, log_stream)
        self.command_sync_retries = max(0, min(5, int(command_sync_retries)))
        self.intents = intents or Intents.default()

        configured_servers = test_servers
        if configured_servers is None:
            configured_servers = os.environ.get("MATADOR_TEST_SERVER_IDS", "")
            configured_servers = [
                item.strip() for item in configured_servers.split(",") if item.strip()
            ]
        elif isinstance(configured_servers, str):
            configured_servers = [configured_servers]

        server_ids = []
        for value in [*(configured_servers or []), *( [test_server] if test_server else [] )]:
            server_id = str(value).strip()
            if not server_id:
                raise ValueError("test_servers cannot contain an empty server ID.")
            if server_id not in server_ids:
                server_ids.append(server_id)

        env_single = os.environ.get("MATADOR_TEST_SERVER_ID")
        if not server_ids and env_single:
            server_ids.append(env_single.strip())
        self.test_servers = tuple(server_ids)
        self.auto_discover_servers = not bool(self.test_servers)
        self.test_server = (
            str(test_server).strip() if test_server else
            (self.test_servers[0] if len(self.test_servers) == 1 else None)
        )

        if shard is not None:
            if not isinstance(shard, (tuple, list)) or len(shard) != 2:
                raise ValueError("shard must be a pair: (shard_index, shard_count).")
            index, count = (int(shard[0]), int(shard[1]))
            if count < 1 or not 0 <= index < count:
                raise ValueError("shard must satisfy 0 <= index < count and count >= 1.")
            self.shard = (index, count)
        else:
            self.shard = None

        self._native_factory = _native_factory
        self._native: Any = None
        self._token: str | None = None
        self._events: dict[str, Callable[..., Any]] = {}
        self._listeners: dict[str, list[Callable[..., Any]]] = defaultdict(list)
        self.user: User | None = None
        self.guilds: list[Guild] = []
        self._ready = asyncio.Event()
        self._component_handlers: dict[tuple[str, str], Callable[..., Any]] = {}
        self._registered_app_commands: set[str] = set()
        self._pending_app_command_tree: Any = None
        self._last_app_command_tree: Any = None
        self._command_sync_lock = asyncio.Lock()

    async def setup_hook(self) -> None:
        """Runs after the native driver is created and before its connection starts."""
        return None

    def event(self, callback: Callable[..., Any] | None = None):
        def register(function: Callable[..., Any]):
            name = function.__name__
            if not name.startswith("on_"):
                raise TypeError("Event callbacks must be named on_<event>.")
            self._events[name] = function
            setattr(self, name, function)
            return function
        return register(callback) if callback is not None else register

    def add_listener(self, callback: Callable[..., Any], name: str | None = None) -> None:
        event_name = name or callback.__name__
        if not event_name.startswith("on_"):
            raise TypeError("Listener names must use the on_<event> form.")
        self._listeners[event_name].append(callback)

    def listen(self, name: str | None = None):
        def register(callback: Callable[..., Any]):
            event_name = name or callback.__name__
            if not event_name.startswith("on_"):
                event_name = "on_" + event_name
            self.add_listener(callback, event_name)
            return callback
        return register

    def remove_listener(self, callback: Callable[..., Any], name: str | None = None) -> None:
        event_name = name or callback.__name__
        listeners = self._listeners.get(event_name, [])
        if callback in listeners:
            listeners.remove(callback)

    async def _emit(self, name: str, *args: Any) -> None:
        callback = self._events.get(name)
        callbacks = ([callback] if callback else []) + list(self._listeners.get(name, []))
        for handler in callbacks:
            try:
                result = handler(*args)
                if inspect.isawaitable(result):
                    await result
            except asyncio.CancelledError:
                raise
            except Exception:
                self.logger.exception("Event handler failed: %s (%s)", name, getattr(handler, "__name__", repr(handler)))

    def get_guild(self, guild_id: str | int) -> Guild | None:
        data = self._server_data(guild_id)
        return Guild(self, data) if data else None

    def get_channel(self, channel_id: str | int) -> TextChannel | None:
        native = self._native
        cache = getattr(native, "cache", None)
        if cache is not None:
            data = cache.channel(str(channel_id))
            if data:
                return TextChannel(self, data)
        return None

    def get_user(self, user_id: str | int) -> User | None:
        native = self._native
        cache = getattr(native, "cache", None)
        if cache is not None:
            for relation in getattr(cache, "relations", {}).values():
                user = relation.get("user", {})
                if str(user.get("id")) == str(user_id):
                    return User(user)
            for server in getattr(cache, "servers", {}).values():
                for member in server.get("members", []):
                    user = member.get("user", {})
                    if str(user.get("id")) == str(user_id):
                        return User(user)
        return None

    def _server_data(self, guild_id: str | int | None) -> dict[str, Any] | None:
        if guild_id is None or self._native is None:
            return None
        cache = getattr(self._native, "cache", None)
        return cache.server(str(guild_id)) if cache is not None else None

    async def wait_until_ready(self) -> None:
        await self._ready.wait()

    def is_ready(self) -> bool:
        return self._ready.is_set()

    def _require_native(self) -> Any:
        if self._native is None:
            raise RuntimeError("The Matador driver is not connected yet.")
        return self._native

    def _make_native(self, token: str) -> Any:
        factory = self._native_factory
        if factory is None:
            try:
                from matador import Bot as MatadorBot
            except ImportError as error:
                raise RuntimeError(
                    "Install the Matador driver with: pip install 'bixie-bridge[matador]'"
                ) from error
            factory = MatadorBot
        options = {}
        if len(self.test_servers) == 1:
            # Keep the legacy native option for single-server installations.
            # Multi-server command registration is performed explicitly by Bridge.
            options["test_server"] = self.test_servers[0]
        if self.shard is not None:
            options["shard"] = self.shard
        return factory(token, **options)

    def _bind_native(self, native: Any) -> None:
        native.on("READY")(self._native_ready)
        native.on("MESSAGE_CREATE")(self._native_message)
        native.on("MESSAGE_UPDATE")(self._native_message_update)
        native.on("MESSAGE_DELETE")(self._native_message_delete)
        native.on("SERVER_CREATE")(self._native_server_join)
        native.on("SERVER_UPDATE")(self._native_server_update)
        native.on("SERVER_DELETE")(self._native_server_remove)
        native.on("CHANNEL_CREATE")(self._native_channel_create)
        native.on("CHANNEL_UPDATE")(self._native_channel_update)
        native.on("CHANNEL_DELETE")(self._native_channel_delete)
        native.on("ROLE_CREATE")(self._native_role_create)
        native.on("ROLE_UPDATE")(self._native_role_update)
        native.on("ROLE_DELETE")(self._native_role_delete)
        native.on("MEMBER_JOIN")(self._native_member_join)
        native.on("MEMBER_UPDATE")(self._native_member_update)
        native.on("MEMBER_ROLE_UPDATE")(self._native_member_role_update)
        native.on("MEMBER_LEAVE")(self._native_member_remove)
        native.on("REACTION_ADD")(self._native_reaction_add)
        native.on("REACTION_REMOVE")(self._native_reaction_remove)

    async def _native_ready(self, data: dict[str, Any]) -> None:
        me = data.get("me") if isinstance(data, dict) else None
        self.user = User(me) if me else None
        cache = getattr(self._native, "cache", None)
        self.guilds = [
            Guild(self, server)
            for server in getattr(cache, "servers", {}).values()
        ] if cache is not None else []
        self._ready.set()
        self.logger.info(
            "Matador Gateway ready; discovered %d server(s).",
            len(self.guilds),
        )

        tree = self._pending_app_command_tree or self._last_app_command_tree
        if tree is not None and (self.shard is None or self.shard[0] == 0):
            try:
                await self._sync_app_commands(tree)
            except asyncio.CancelledError:
                raise
            except Exception:
                self.logger.exception("Automatic slash-command synchronization failed after READY.")
        await self._emit("on_ready")

    async def _native_message(self, data: dict[str, Any]) -> None:
        await self._emit("on_message", Message(self, dict(data)))

    async def _native_message_update(self, data: dict[str, Any]) -> None:
        await self._emit("on_message_edit", Message(self, dict(data)))

    async def _native_message_delete(self, data: dict[str, Any]) -> None:
        await self._emit("on_message_delete", Message(self, dict(data)))

    def _upsert_guild(self, data: dict[str, Any]) -> Guild:
        guild = Guild(self, dict(data))
        self.guilds = [item for item in self.guilds if item.id != guild.id]
        self.guilds.append(guild)
        return guild

    async def _native_server_join(self, data: dict[str, Any]) -> None:
        guild = self._upsert_guild(data)
        self.logger.info("Bot joined server %s (%s).", guild.name, guild.id)
        await self._emit("on_guild_join", guild)
        tree = self._last_app_command_tree or self._pending_app_command_tree
        if self.auto_discover_servers and tree is not None:
            try:
                await self._sync_app_commands(tree, guild=guild.id)
            except asyncio.CancelledError:
                raise
            except Exception:
                self.logger.exception("Could not register Bridge commands in newly joined server %s.", guild.id)

    async def _native_server_update(self, data: dict[str, Any]) -> None:
        # Matador cache merges partial SERVER_UPDATE events with the existing
        # server snapshot. Expose that full view to discord.py-shaped handlers.
        server_data = self._server_data(data.get("id")) or data
        await self._emit("on_guild_update", self._upsert_guild(server_data))

    async def _native_server_remove(self, data: dict[str, Any]) -> None:
        guild_id = str(data.get("id", ""))
        removed = next((item for item in self.guilds if item.id == guild_id), None)
        self.guilds = [item for item in self.guilds if item.id != guild_id]
        self.logger.info("Bot left server %s.", guild_id)
        await self._emit("on_guild_remove", Guild(self, dict(data)))

    async def _native_channel_create(self, data: dict[str, Any]) -> None:
        await self._emit("on_guild_channel_create", TextChannel(self, dict(data)))

    async def _native_channel_update(self, data: dict[str, Any]) -> None:
        # The native event supplies the current snapshot, not a guaranteed before/after pair.
        await self._emit("on_bridge_channel_update", TextChannel(self, dict(data)))

    async def _native_channel_delete(self, data: dict[str, Any]) -> None:
        await self._emit("on_guild_channel_delete", TextChannel(self, dict(data)))

    async def _native_role_create(self, data: dict[str, Any]) -> None:
        await self._emit("on_guild_role_create", _Entity(dict(data)))
        await self._emit("on_bridge_role_create", _Entity(dict(data)))

    async def _native_role_update(self, data: dict[str, Any]) -> None:
        await self._emit("on_bridge_role_update", _Entity(dict(data)))

    async def _native_role_delete(self, data: dict[str, Any]) -> None:
        await self._emit("on_guild_role_delete", _Entity(dict(data)))
        await self._emit("on_bridge_role_delete", _Entity(dict(data)))

    async def _native_member_join(self, data: dict[str, Any]) -> None:
        member = data.get("member", data)
        await self._emit("on_member_join", _Entity(member))

    async def _native_member_update(self, data: dict[str, Any]) -> None:
        member = data.get("member", data)
        await self._emit("on_bridge_member_update", _Entity(dict(member)))

    async def _native_member_role_update(self, data: dict[str, Any]) -> None:
        member = data.get("member", data)
        await self._emit("on_bridge_member_role_update", _Entity(dict(member)))

    async def _native_reaction_add(self, data: dict[str, Any]) -> None:
        await self._emit("on_bridge_reaction_add", _Entity(dict(data)))

    async def _native_reaction_remove(self, data: dict[str, Any]) -> None:
        await self._emit("on_bridge_reaction_remove", _Entity(dict(data)))

    async def _native_member_remove(self, data: dict[str, Any]) -> None:
        member = data.get("member", data)
        await self._emit("on_member_remove", _Entity(member))

    def add_view(self, view: Any, *, message_id: str | int | None = None) -> None:
        """Register a persistent view's callbacks during setup_hook."""
        if message_id is not None:
            raise BridgeCompatibilityError(
                "Message-specific view registration is not implemented; register a persistent view globally."
            )
        if not hasattr(view, "to_matador") or not hasattr(view, "children"):
            raise TypeError("view must be a discord.ui.View.")
        view.to_matador()
        self._register_view(view)

    def _register_view(self, view: Any) -> None:
        native = self._require_native()
        if not hasattr(native, "_handle"):
            raise BridgeCompatibilityError("The installed Matador SDK cannot register component callbacks.")
        for item in view.children:
            if not item.custom_id or item.callback is None:
                continue
            kind = "menu" if type(item).__name__ == "Select" else "button"
            key = (kind, item.custom_id)
            callback = item.callback
            prior = self._component_handlers.get(key)
            if prior is not None:
                if prior is not callback:
                    raise BridgeCompatibilityError(
                        "A different component callback already uses custom_id '" + item.custom_id + "'."
                    )
                continue

            def make_handler(component: Any, component_callback: Callable[..., Any]):
                async def invoke(native_interaction: Any):
                    if type(component).__name__ == "Select":
                        component.values = list(getattr(native_interaction, "values", []) or [])
                    interaction = DiscordInteraction(self, native_interaction)
                    result = component_callback(interaction, component)
                    if inspect.isawaitable(result):
                        await result
                return invoke

            native._handle(kind, item.custom_id)(make_handler(item, callback))
            self._component_handlers[key] = callback

    def _message_fields(
        self, content: str | None = None, *, embed: Embed | None = None,
        embeds: list[Embed] | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        view = kwargs.pop("view", None)
        if view is not None:
            if not hasattr(view, "to_matador") or not hasattr(view, "children"):
                raise BridgeCompatibilityError("view must be a supported discord.ui.View.")
            component_payload = view.to_matador()
            self._register_view(view)
        else:
            component_payload = {}
        unsupported = [name for name in ("file", "files", "attachments", "stickers") if kwargs.get(name)]
        if unsupported:
            raise BridgeCompatibilityError(
                "The current Matador driver cannot preserve: " + ", ".join(unsupported)
            )
        payload: dict[str, Any] = {}
        if content is not None:
            payload["content"] = str(content)
        cards = []
        if embed is not None:
            cards.append(embed.to_matador_card())
        for item in embeds or []:
            if not isinstance(item, Embed):
                raise TypeError("embeds must contain Bridge Embed objects.")
            cards.append(item.to_matador_card())
        if cards:
            payload["cards"] = cards
        payload.update(component_payload)
        allowed = {"reply_to"}
        extra = {key: value for key, value in kwargs.items() if key in allowed}
        unknown = set(kwargs) - allowed - {"file", "files", "attachments", "stickers"}
        if unknown:
            raise BridgeCompatibilityError("Unsupported message options: " + ", ".join(sorted(unknown)))
        payload.update(extra)
        return payload

    async def _send(
        self, channel_id: str, content: str | None = None, *,
        embed: Embed | None = None, embeds: list[Embed] | None = None,
        **kwargs: Any
    ) -> Message:
        fields = self._message_fields(content, embed=embed, embeds=embeds, **kwargs)
        result = await self._require_native().messages.send(channel_id, **fields)
        return Message(self, dict(result))


    def _register_app_command_handlers(self, tree: Any) -> None:
        native = self._require_native()
        if not hasattr(native, "_handle"):
            raise BridgeCompatibilityError("The installed Matador SDK lacks the required command hooks.")

        for app_command in tree.get_commands():
            command_name = app_command.name
            if command_name in self._registered_app_commands:
                continue

            def make_handler(callback: Callable[..., Any]):
                async def invoke(matador_interaction: Any, **options: Any):
                    interaction = DiscordInteraction(self, matador_interaction)
                    result = callback(interaction, **options)
                    if inspect.isawaitable(result):
                        await result
                return invoke

            native._handle("command", command_name)(make_handler(app_command.callback))
            self._registered_app_commands.add(command_name)

    async def _create_app_command_with_retry(
        self, native: Any, app_id: str, server_id: str,
        definition: dict[str, Any]
    ) -> bool:
        """Create one command, retrying transient failures without duplicating writes."""
        fields = {
            "name": definition["name"],
            "about": definition["about"],
            "server": server_id,
        }
        if "options" in definition:
            fields["options"] = definition["options"]

        for attempt in range(self.command_sync_retries + 1):
            try:
                await native.commands.create(app_id, **fields)
                return True
            except asyncio.CancelledError:
                raise
            except Exception as error:
                status = getattr(error, "status", None)
                retryable = (
                    status == 429 or (isinstance(status, int) and status >= 500) or
                    isinstance(error, (OSError, asyncio.TimeoutError)) or
                    isinstance(getattr(error, "__cause__", None), (OSError, asyncio.TimeoutError))
                )
                if not retryable or attempt >= self.command_sync_retries:
                    raise

                # The server may have accepted the POST even if its response was
                # lost. Re-read the scoped registry before sending the POST again.
                try:
                    current = await native.commands.list(app_id)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    self.logger.exception(
                        "Could not verify whether Matador accepted command %s in server %s; "
                        "refusing to repeat an uncertain write.",
                        definition["name"], server_id,
                    )
                    raise
                if not isinstance(current, list):
                    raise BridgeCompatibilityError(
                        "Could not verify command registration state after a transient write failure; "
                        "refusing to risk a duplicate."
                    )
                matches = [
                    item for item in current
                    if item.get("name") == definition["name"] and
                    str(item.get("server_id", item.get("server")) or "") == server_id
                ]
                if matches:
                    if len(matches) == 1:
                        prior = matches[0]
                        prior_about = prior.get("about") or prior.get("description")
                        prior_options = prior.get("options") or []
                        if (
                            prior_about == definition["about"] and
                            prior_options == definition.get("options", [])
                        ):
                            self.logger.info(
                                "Matador accepted command %s in server %s despite a lost response.",
                                definition["name"], server_id,
                            )
                            return False
                    raise BridgeCompatibilityError(
                        "A different command named '" + definition["name"] +
                        "' appeared in server '" + server_id + "' during retry recovery."
                    )

                delay = min(0.5 * (2 ** attempt), 5.0)
                self.logger.warning(
                    "Temporary failure creating slash command %s in server %s (attempt %d/%d): %s; retrying in %.1fs.",
                    definition["name"], server_id, attempt + 1,
                    self.command_sync_retries + 1, error, delay,
                )
                await asyncio.sleep(delay)

        return False

    async def _sync_app_commands(
        self, tree: Any, *, guild: Any = None,
        guilds: list[Any] | tuple[Any, ...] | set[Any] | None = None
    ) -> list[Any]:
        if self._native is None:
            raise RuntimeError("Application commands can only sync after the Matador client has been created.")
        if guild is not None and guilds is not None:
            raise BridgeCompatibilityError("Pass either guild or guilds, not both.")
        self._last_app_command_tree = tree
        if self.shard is not None and self.shard[0] != 0:
            # Every shard needs local interaction handlers, but one process owns
            # the shared application-command registry to avoid duplicate writes.
            self._register_app_command_handlers(tree)
            self.logger.info(
                "Shard %d/%d registered local slash-command handlers; shard 0 owns remote synchronization.",
                self.shard[0], self.shard[1],
            )
            return tree.get_commands()

        cache = getattr(self._native, "cache", None)
        known_servers = {
            str(server_id)
            for server_id in getattr(cache, "servers", {}).keys()
        } if cache is not None else set()

        explicit_scope = guild is not None or guilds is not None
        if guild is not None:
            requested = [str(getattr(guild, "id", guild))]
        elif guilds is not None:
            requested = [str(getattr(item, "id", item)) for item in guilds]
        elif self.test_servers:
            requested = list(self.test_servers)
        else:
            requested = sorted(known_servers)

        if len(set(requested)) != len(requested):
            raise BridgeCompatibilityError("The guilds list contains duplicate server IDs.")
        if any(not item.strip() for item in requested):
            raise BridgeCompatibilityError("The server list contains an empty server ID.")

        allowed = set(self.test_servers)
        if allowed:
            outside = [item for item in requested if item not in allowed]
            if outside:
                raise BridgeCompatibilityError(
                    "Command sync targets servers outside the configured test_servers allow-list: " +
                    ", ".join(outside)
                )
        elif explicit_scope:
            outside = [item for item in requested if item not in known_servers]
            if outside:
                raise BridgeCompatibilityError(
                    "Bridge can only sync commands to servers currently discovered through the Matador Gateway: " +
                    ", ".join(outside)
                )

        self._register_app_command_handlers(tree)
        if self.auto_discover_servers and not explicit_scope and not self._ready.is_set():
            self._pending_app_command_tree = tree
            self.logger.info(
                "Queued slash-command sync until READY so Bridge can discover every joined server."
            )
            return tree.get_commands()
        if not requested:
            self._pending_app_command_tree = tree
            self.logger.info(
                "Slash commands are ready; no servers have been discovered yet. "
                "Bridge will sync automatically when the bot joins a server."
            )
            return tree.get_commands()

        native = self._native
        if not hasattr(native, "commands") or not hasattr(native.commands, "create"):
            raise BridgeCompatibilityError("The installed Matador SDK does not expose command creation.")
        if not hasattr(native, "me"):
            raise BridgeCompatibilityError("The installed Matador SDK does not expose the bot identity endpoint.")

        async with self._command_sync_lock:
            app_id = (await native.me())["id"]
            existing_items = await native.commands.list(app_id)
            if not isinstance(existing_items, list):
                raise BridgeCompatibilityError("Matador returned an invalid command list; no commands were created.")

            unscoped = [
                item for item in existing_items
                if item.get("server_id", item.get("server")) is None
            ]

            # Validate every server before the first write.
            prepared: list[tuple[str, Any, dict[str, Any], bool]] = []
            for server_id in requested:
                existing = [
                    item for item in existing_items
                    if str(item.get("server_id", item.get("server")) or "") == server_id
                ]
                for app_command in tree.get_commands():
                    definition = app_command.to_matador()
                    if any(item.get("name") == definition["name"] for item in unscoped):
                        raise BridgeCompatibilityError(
                            "The command list contains '" + definition["name"] +
                            "' without a verifiable server scope. Bridge will not risk creating a duplicate."
                        )
                    conflicts = [item for item in existing if item.get("name") == definition["name"]]
                    if len(conflicts) > 1:
                        raise BridgeCompatibilityError(
                            "Server '" + server_id + "' has multiple commands named '" + definition["name"] + "'."
                        )
                    if conflicts:
                        prior = conflicts[0]
                        prior_about = prior.get("about") or prior.get("description")
                        prior_options = prior.get("options") or []
                        if prior_about != definition["about"] or prior_options != definition.get("options", []):
                            raise BridgeCompatibilityError(
                                "Server '" + server_id + "' already has a different command named '" +
                                definition["name"] +
                                "'. Rename it or update it manually; Bridge will not delete or overwrite it."
                            )
                        prepared.append((server_id, app_command, definition, False))
                    else:
                        prepared.append((server_id, app_command, definition, True))

            created = 0
            for server_id, app_command, definition, should_create in prepared:
                if not should_create:
                    continue
                if await self._create_app_command_with_retry(
                    native, app_id, server_id, definition
                ):
                    created += 1

            self._pending_app_command_tree = None
            self.logger.info(
                "Slash-command sync completed for %d server(s): %d created, %d already present.",
                len(requested),
                created,
                len(prepared) - created,
            )
            return tree.get_commands()

    async def start(self, token: str, *, reconnect: bool = True) -> None:
        if not isinstance(token, str) or not token.strip():
            raise ValueError("A Matador bot token is required.")
        self._token = token
        self._ready.clear()
        self._component_handlers.clear()
        self._registered_app_commands.clear()
        self.guilds.clear()
        self._native = self._make_native(token)
        self._bind_native(self._native)
        self.logger.info(
            "Starting Matador bot client%s.",
            " with automatic server discovery" if self.auto_discover_servers else
            " with %d configured test server(s)" % len(self.test_servers),
        )
        try:
            await self.setup_hook()
            await self._native.start()
        except asyncio.CancelledError:
            self.logger.info("Matador bot client stopped.")
            raise
        except Exception:
            self.logger.exception("Matador bot client terminated because of an unrecoverable error.")
            raise

    async def close(self) -> None:
        if self._native is not None:
            await self._native.close()
            self.logger.info("Matador bot client closed.")

    def run(self, token: str, **_: Any) -> None:
        try:
            asyncio.run(self.start(token))
        except KeyboardInterrupt:
            pass


class Bot(Client):
    def __init__(self, command_prefix: Any, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        if not callable(command_prefix) and not isinstance(command_prefix, (str, tuple, list)):
            raise TypeError("command_prefix must be a string, a sequence of strings or a callable.")
        self.command_prefix = command_prefix
        self._commands: dict[str, Command] = {}
        from discord.app_commands import CommandTree
        self.tree = CommandTree(self)
        self._cogs: dict[str, Any] = {}
        self._extensions: dict[str, Any] = {}
        self._extension_cogs: dict[str, set[str]] = {}

    def _register_command(
        self,
        callback: Callable[..., Any],
        *,
        name: str | None = None,
        aliases: list[str] | tuple[str, ...] = (),
        description: str | None = None,
        cog_name: str | None = None,
    ) -> Command:
        command_name = name or callback.__name__
        command = Command(
            callback, name=command_name,
            aliases=tuple(str(alias) for alias in aliases),
            description=description
        )
        for key in (command_name, *command.aliases):
            normalized = key.casefold()
            if normalized in self._commands:
                raise ValueError("Command or alias already registered: " + key)
        for key in (command_name, *command.aliases):
            self._commands[key.casefold()] = command
        if cog_name:
            command.cog_name = cog_name
        return command

    def command(
        self, name: str | None = None, *, aliases: list[str] | tuple[str, ...] = (),
        description: str | None = None, **options: Any
    ):
        if options:
            unsupported = ", ".join(sorted(options))
            raise BridgeCompatibilityError("Unsupported command options: " + unsupported)

        def register(callback: Callable[..., Any]) -> Callable[..., Any]:
            self._register_command(
                callback, name=name, aliases=aliases, description=description
            )
            return callback

        return register

    async def add_cog(self, cog: Any, *, override: bool = False) -> Any:
        cog_name = getattr(cog, "qualified_name", type(cog).__name__)
        if cog_name in self._cogs and not override:
            raise ValueError("Cog already loaded: " + cog_name)
        if cog_name in self._cogs:
            await self.remove_cog(cog_name)

        load_hook = getattr(cog, "cog_load", None)
        if callable(load_hook):
            result = load_hook()
            if inspect.isawaitable(result):
                await result

        command_keys: set[str] = set()
        listener_pairs: list[tuple[Callable[..., Any], str]] = []
        for attribute_name in dir(cog):
            if attribute_name.startswith("_"):
                continue
            bound = getattr(cog, attribute_name)
            function = getattr(bound, "__func__", bound)
            metadata = getattr(function, "__bridge_prefix_command__", None)
            if metadata is not None and callable(bound):
                command = self._register_command(
                    bound,
                    name=metadata.get("name"),
                    aliases=metadata.get("aliases", ()),
                    description=metadata.get("description"),
                    cog_name=cog_name,
                )
                command_keys.update(key.casefold() for key in (command.name, *command.aliases))
            listener_name = getattr(function, "__bridge_listener_name__", None)
            if listener_name and callable(bound):
                self.add_listener(bound, listener_name)
                listener_pairs.append((bound, listener_name))

        self._cogs[cog_name] = {
            "instance": cog,
            "commands": command_keys,
            "listeners": listener_pairs,
        }
        return cog

    async def remove_cog(self, name: str) -> Any:
        entry = self._cogs.pop(name, None)
        if entry is None:
            return None
        for key in entry["commands"]:
            self._commands.pop(key, None)
        for callback, event_name in entry["listeners"]:
            self.remove_listener(callback, event_name)
        unload_hook = getattr(entry["instance"], "cog_unload", None)
        if callable(unload_hook):
            result = unload_hook()
            if inspect.isawaitable(result):
                await result
        return entry["instance"]

    def get_cog(self, name: str) -> Any:
        entry = self._cogs.get(name)
        return entry["instance"] if entry else None

    async def load_extension(self, name: str, *, package: str | None = None) -> None:
        if name in self._extensions:
            raise ValueError("Extension already loaded: " + name)
        module = importlib.import_module(name, package=package)
        setup = getattr(module, "setup", None)
        if not callable(setup):
            sys.modules.pop(module.__name__, None)
            raise BridgeCompatibilityError("Extension must define setup(bot).")
        before = set(self._cogs)
        try:
            result = setup(self)
            if inspect.isawaitable(result):
                await result
        except Exception:
            for cog_name in set(self._cogs) - before:
                await self.remove_cog(cog_name)
            sys.modules.pop(module.__name__, None)
            raise
        self._extensions[name] = module
        self._extension_cogs[name] = set(self._cogs) - before

    async def unload_extension(self, name: str) -> None:
        module = self._extensions.pop(name, None)
        if module is None:
            raise ValueError("Extension is not loaded: " + name)
        for cog_name in self._extension_cogs.pop(name, set()):
            await self.remove_cog(cog_name)
        teardown = getattr(module, "teardown", None)
        if callable(teardown):
            result = teardown(self)
            if inspect.isawaitable(result):
                await result
        sys.modules.pop(module.__name__, None)

    async def reload_extension(self, name: str, *, package: str | None = None) -> None:
        if name not in self._extensions:
            await self.load_extension(name, package=package)
            return
        module = self._extensions[name]
        for cog_name in self._extension_cogs.pop(name, set()):
            await self.remove_cog(cog_name)
        teardown = getattr(module, "teardown", None)
        if callable(teardown):
            result = teardown(self)
            if inspect.isawaitable(result):
                await result
        try:
            module = importlib.reload(module)
            setup = getattr(module, "setup", None)
            if not callable(setup):
                raise BridgeCompatibilityError("Extension must define setup(bot).")
            before = set(self._cogs)
            result = setup(self)
            if inspect.isawaitable(result):
                await result
            self._extensions[name] = module
            self._extension_cogs[name] = set(self._cogs) - before
        except Exception:
            self._extensions.pop(name, None)
            self._extension_cogs.pop(name, None)
            raise

    def get_command(self, name: str) -> Command | None:
        return self._commands.get(str(name).casefold())

    async def _native_message(self, data: dict[str, Any]) -> None:
        message = Message(self, dict(data))
        if self._events.get("on_message") or self._listeners.get("on_message"):
            await self._emit("on_message", message)
        else:
            await self.process_commands(message)

    async def process_commands(self, message: Message) -> None:
        if self.user and message.author.id == self.user.id:
            return
        prefixes = self.command_prefix
        if callable(prefixes):
            prefixes = prefixes(self, message)
            if inspect.isawaitable(prefixes):
                prefixes = await prefixes
        prefixes = (prefixes,) if isinstance(prefixes, str) else tuple(prefixes)
        prefix = next((item for item in prefixes if isinstance(item, str) and message.content.startswith(item)), None)
        if not prefix:
            return
        body = message.content[len(prefix):].strip()
        if not body:
            return
        try:
            parts = shlex.split(body)
        except ValueError:
            return
        command = self.get_command(parts[0])
        if command is None:
            return
        context = Context(self, message, prefix, command)
        parameters = list(inspect.signature(command.callback).parameters.values())[1:]
        raw_args = parts[1:]
        args: list[Any] = []
        for index, parameter in enumerate(parameters):
            if parameter.kind is inspect.Parameter.KEYWORD_ONLY:
                value = " ".join(raw_args[index:])
                args.append(self._convert(value, parameter.annotation))
                break
            if index >= len(raw_args):
                if parameter.default is inspect.Parameter.empty:
                    return
                break
            args.append(self._convert(raw_args[index], parameter.annotation))
        result = command.callback(context, *args)
        if inspect.isawaitable(result):
            await result

    @staticmethod
    def _convert(value: str, annotation: Any) -> Any:
        annotation_name = annotation if isinstance(annotation, str) else getattr(annotation, "__name__", None)
        if annotation in (inspect.Parameter.empty, str) or annotation_name == "str":
            return value
        if annotation is int or annotation_name == "int":
            return int(value)
        if annotation is float or annotation_name == "float":
            return float(value)
        if annotation is bool or annotation_name == "bool":
            return value.casefold() in {"1", "true", "yes", "on"}
        return value
