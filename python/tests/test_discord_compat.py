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




class FakeCommandRegistry:
    def __init__(self):
        self.created = []
        self.existing = []

    async def list(self, app_id):
        return list(self.existing)

    async def create(self, app_id, **fields):
        self.created.append((str(app_id), fields))
        self.existing.append({
            "name": fields["name"],
            "about": fields["about"],
            "options": fields.get("options", []),
            "server_id": fields["server"],
        })


class FakeMatadorInteraction:
    def __init__(self):
        self.id = "interaction-1"
        self.token = "interaction-token"
        self.name = "hello"
        self.data = {"name": "hello", "options": {"who": "World"}}
        self.user = {"id": "member-1", "name": "Neko"}
        self.server_id = "test-server"
        self.channel_id = "channel-1"
        self.answers = []

    async def reply(self, **fields):
        self.answers.append(("reply", fields))

    async def wait(self, **fields):
        self.answers.append(("wait", fields))

    async def update(self, **fields):
        self.answers.append(("update", fields))

    async def edit(self, **fields):
        self.answers.append(("edit", fields))

    async def delete(self):
        self.answers.append(("delete", {}))


class FakeMatadorBot:
    def __init__(self, token, **options):
        self.token = token
        self.options = options
        self.handlers = {}
        self.cache = FakeCache()
        self.messages = FakeMessages()
        self.commands = FakeCommandRegistry()
        self.handlers = {}
        self.app_id = "bridge-app"
        self.closed = False

    async def me(self):
        return {"id": self.app_id}

    def _handle(self, kind, name):
        def register(callback):
            self.handlers[(kind, name)] = callback
            return callback
        return register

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


    async def test_app_command_sync_creates_only_missing_test_server_commands(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot("!", test_server="test-server", _native_factory=factory)
        callback_calls = []

        @bot.tree.command(name="hello", description="Say hello")
        async def hello(interaction: discord.Interaction, who: str):
            callback_calls.append(who)
            await interaction.response.send_message("Hello " + who)

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        await bot.start("token")
        native = natives[0]
        self.assertEqual(len(native.commands.created), 1)
        app_id, definition = native.commands.created[0]
        self.assertEqual(app_id, "bridge-app")
        self.assertEqual(definition["server"], "test-server")
        self.assertEqual(definition["name"], "hello")
        self.assertEqual(
            definition["options"],
            [{"name": "who", "about": "who", "kind": "text", "required": True}],
        )

        interaction = FakeMatadorInteraction()
        handler = native.handlers[("command", "hello")]
        await handler(interaction, who="World")
        self.assertEqual(callback_calls, ["World"])
        self.assertEqual(interaction.answers, [("reply", {"content": "Hello World"})])

    async def test_app_command_sync_requires_test_server_and_never_replaces_global_list(self):
        bot = commands.Bot("!", _native_factory=lambda token, **opts: FakeMatadorBot(token, **opts))

        @bot.tree.command(name="hello", description="Say hello")
        async def hello(interaction: discord.Interaction):
            await interaction.response.send_message("hi")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        with self.assertRaises(BridgeCompatibilityError):
            await bot.start("token")
        self.assertEqual(bot._native.commands.created, [])

    async def test_app_command_conflicts_are_not_deleted_or_overwritten(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            native.commands.existing = [{
                "name": "hello",
                "about": "Different command",
                "options": [],
                "server_id": "test-server",
            }]
            natives.append(native)
            return native

        bot = commands.Bot("!", test_server="test-server", _native_factory=factory)

        @bot.tree.command(name="hello", description="Say hello")
        async def hello(interaction: discord.Interaction):
            await interaction.response.send_message("hi")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        with self.assertRaises(BridgeCompatibilityError):
            await bot.start("token")
        self.assertEqual(natives[0].commands.created, [])
