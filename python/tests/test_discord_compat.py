import unittest

import discord
from discord.ext import commands

from bixie_bridge.discord_compat import BridgeCompatibilityError


class FakeCache:
    servers = {}
    relations = {}

    def channel(self, channel_id):
        return None

    def server(self, server_id):
        return None


class FakeMessages:
    def __init__(self):
        self.sent = []

    async def send(self, channel_id, **payload):
        self.sent.append((str(channel_id), payload))
        return {
            "id": "sent-" + str(len(self.sent)),
            "channel_id": str(channel_id),
            "content": payload.get("content", ""),
            "author": {"id": "bot", "username": "BridgeBot"},
        }

    async def edit(self, channel_id, message_id, **payload):
        return {
            "id": str(message_id),
            "channel_id": str(channel_id),
            "content": payload.get("content", ""),
            "author": {"id": "bot"},
        }

    async def delete(self, channel_id, message_id):
        return None


class FakeMatadorBot:
    def __init__(self, token, **options):
        self.token = token
        self.options = options
        self.handlers = {}
        self.cache = FakeCache()
        self.messages = FakeMessages()
        self.closed = False

    def on(self, event):
        def register(callback):
            self.handlers[event] = callback
            return callback
        return register

    async def start(self):
        await self.handlers["READY"]({"me": {"id": "bot", "username": "BridgeBot"}})
        await self.handlers["MESSAGE_CREATE"]({
            "id": "incoming-1",
            "channel_id": "channel-1",
            "server_id": "server-1",
            "content": "!ping",
            "author": {"id": "member-1", "username": "Neko", "name": "Neko"},
        })
        await self.handlers["MESSAGE_CREATE"]({
            "id": "incoming-2",
            "channel_id": "channel-1",
            "server_id": "server-1",
            "content": "!card",
            "author": {"id": "member-1", "username": "Neko", "name": "Neko"},
        })

    async def close(self):
        self.closed = True


class DiscordCompatTests(unittest.IsolatedAsyncioTestCase):
    async def test_commands_events_and_simple_embeds_use_the_matador_driver(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot(
            command_prefix="!",
            intents=discord.Intents.default(),
            test_server="test-server",
            _native_factory=factory,
        )
        ready = []

        @bot.event
        async def on_ready():
            ready.append(bot.user.id)

        @bot.command()
        async def ping(ctx):
            await ctx.send("pong")

        @bot.command()
        async def card(ctx):
            embed = discord.Embed(title="Bridge", description="It works", color=0x7755CC)
            await ctx.send(embed=embed)

        await bot.start("matador-test-token")

        self.assertEqual(ready, ["bot"])
        self.assertEqual(natives[0].token, "matador-test-token")
        self.assertEqual(natives[0].options["test_server"], "test-server")
        self.assertEqual(len(natives[0].messages.sent), 2)
        self.assertEqual(natives[0].messages.sent[0][1]["content"], "pong")
        self.assertEqual(
            natives[0].messages.sent[1][1]["cards"][0],
            {"title": "Bridge", "text": "It works", "color": "#7755cc"},
        )

    async def test_custom_message_event_can_process_commands_explicitly(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot("!", _native_factory=factory)
        called = []

        @bot.command()
        async def ping(ctx):
            called.append("ping")

        @bot.event
        async def on_message(message):
            called.append("message")
            await bot.process_commands(message)

        await bot.start("token")
        self.assertEqual(called, ["message", "ping", "message"])

    async def test_mention_prefix_resolver_and_listen_decorator(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot(
            command_prefix=commands.when_mentioned_or("!"),
            _native_factory=factory,
        )
        observed = []

        @bot.listen()
        async def on_ready():
            observed.append("listener-ready")

        await bot.start("token")
        self.assertEqual(observed, ["listener-ready"])
        prefixes = commands.when_mentioned_or("!")(bot, None)
        self.assertEqual(prefixes, ("<@bot> ", "<@!bot> ", "!"))

    def test_unmapped_message_features_fail_visibly(self):
        bot = commands.Bot("!", _native_factory=lambda *_args, **_kwargs: None)
        with self.assertRaises(BridgeCompatibilityError):
            bot._message_fields("hello", view=object())

    def test_intents_are_a_compatibility_container_not_destination_permissions(self):
        intents = discord.Intents.all()
        self.assertTrue(intents.message_content)
        self.assertTrue(intents.guilds)
