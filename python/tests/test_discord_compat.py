import sys
import tempfile
import unittest
from pathlib import Path

import discord
from discord.ext import commands

from bixie_bridge.discord_compat import BridgeCompatibilityError, configure_logging


class FakeCache:
    def __init__(self, servers=None):
        self.servers = dict(servers or {})
        self.relations = {}

    def channel(self, channel_id):
        for server in self.servers.values():
            for channel in server.get("channels", []):
                if str(channel.get("id")) == str(channel_id):
                    return channel
        return None

    def server(self, server_id):
        return self.servers.get(str(server_id))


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
        self.failures_remaining = 0
        self.create_attempts = 0

    async def list(self, app_id):
        return list(self.existing)

    async def create(self, app_id, **fields):
        self.create_attempts += 1
        if self.failures_remaining:
            self.failures_remaining -= 1
            error = RuntimeError("simulated Matador service unavailable")
            error.status = 503
            raise error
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
        self.cache = FakeCache(options.get("servers"))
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
    async def test_event_handler_failure_is_logged_and_does_not_block_other_listeners(self):
        bot = commands.Bot("!", _native_factory=lambda token, **opts: FakeMatadorBot(token, **opts))
        called = []

        @bot.event
        async def on_message(message):
            raise RuntimeError("simulated listener failure")

        @bot.listen("message")
        async def after_message(message):
            called.append(message.id)

        message = discord.Message(bot, {
            "id": "event-1",
            "channel_id": "channel-1",
            "content": "hello",
            "author": {"id": "user-1", "name": "Neko"},
        })
        with self.assertLogs("bixie_bridge", level="ERROR"):
            await bot._emit("on_message", message)
        self.assertEqual(called, ["event-1"])

    def test_configure_logging_writes_timestamped_bridge_logs(self):
        import io

        stream = io.StringIO()
        logger = configure_logging("DEBUG", stream)
        logger.info("functional logging check")
        self.assertIn("INFO [Bixie Bridge] functional logging check", stream.getvalue())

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


    async def test_cogs_register_prefix_commands_and_listeners(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot("!", _native_factory=factory)
        events = []
        cog = None

        class UtilityCog(commands.Cog):
            async def cog_load(self):
                events.append("loaded")

            async def cog_unload(self):
                events.append("unloaded")

            @commands.command(name="from-cog", aliases=("fc",))
            async def from_cog(self, ctx):
                events.append("command")
                await ctx.send("cog works")

            @commands.Cog.listener()
            async def on_ready(self):
                events.append("ready")

        cog = UtilityCog()
        await bot.add_cog(cog)
        self.assertIs(bot.get_cog("UtilityCog"), cog)
        await bot.start("token")
        self.assertEqual(events[:2], ["loaded", "ready"])
        self.assertIsNotNone(bot.get_command("from-cog"))
        self.assertIs(bot.get_command("fc"), bot.get_command("from-cog"))

        message = discord.Message(bot, {
            "id": "cog-message",
            "channel_id": "channel-1",
            "content": "!from-cog",
            "author": {"id": "member-1", "name": "Neko"},
        })
        await bot.process_commands(message)
        self.assertIn("command", events)
        self.assertEqual(natives[0].messages.sent[-1][1]["content"], "cog works")

        await bot.remove_cog("UtilityCog")
        self.assertIsNone(bot.get_cog("UtilityCog"))
        self.assertIsNone(bot.get_command("from-cog"))
        self.assertEqual(events[-1], "unloaded")

    async def test_extensions_load_and_unload_cogs(self):
        bot = commands.Bot("!", _native_factory=lambda token, **opts: FakeMatadorBot(token, **opts))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            (path / "bridge_test_extension.py").write_text(
                "from discord.ext import commands\n"
                "class ExtensionCog(commands.Cog):\n"
                "    @commands.command()\n"
                "    async def extension_ping(self, ctx):\n"
                "        await ctx.send('extension')\n"
                "async def setup(bot):\n"
                "    await bot.add_cog(ExtensionCog())\n"
                "async def teardown(bot):\n"
                "    return None\n",
                encoding="utf-8",
            )
            sys.path.insert(0, directory)
            try:
                await bot.load_extension("bridge_test_extension")
                self.assertIsNotNone(bot.get_cog("ExtensionCog"))
                self.assertIsNotNone(bot.get_command("extension_ping"))
                await bot.unload_extension("bridge_test_extension")
                self.assertIsNone(bot.get_cog("ExtensionCog"))
                self.assertIsNone(bot.get_command("extension_ping"))
                self.assertNotIn("bridge_test_extension", sys.modules)
            finally:
                sys.path.remove(directory)
                sys.modules.pop("bridge_test_extension", None)

    async def test_command_sync_retries_transient_failures_without_duplicate_commands(self):
        native = FakeMatadorBot("token")
        native.cache.servers = {
            "server-one": {"id": "server-one", "name": "One", "channels": []}
        }
        native.commands.failures_remaining = 1
        bot = commands.Bot("!", _native_factory=lambda token, **opts: native)

        @bot.tree.command(name="status", description="Show status")
        async def status(interaction: discord.Interaction):
            await interaction.response.send_message("ready")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        with self.assertLogs("bixie_bridge", level="WARNING"):
            await bot.start("token")

        self.assertEqual(native.commands.create_attempts, 2)
        self.assertEqual(len(native.commands.created), 1)
        self.assertEqual(native.commands.created[0][1]["server"], "server-one")

    async def test_app_command_sync_discovers_all_servers_without_manual_ids(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            native.cache.servers = {
                "server-one": {"id": "server-one", "name": "One", "channels": []},
                "server-two": {"id": "server-two", "name": "Two", "channels": []},
            }
            natives.append(native)
            return native

        bot = commands.Bot("!", _native_factory=factory)

        @bot.tree.command(name="status", description="Show bot status")
        async def status(interaction: discord.Interaction):
            await interaction.response.send_message("ready")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        await bot.start("token")

        native = natives[0]
        self.assertTrue(bot.auto_discover_servers)
        self.assertEqual({guild.id for guild in bot.guilds}, {"server-one", "server-two"})
        self.assertEqual(
            {fields["server"] for _, fields in native.commands.created},
            {"server-one", "server-two"},
        )
        self.assertEqual(len(native.commands.created), 2)
        self.assertIn(("command", "status"), native.handlers)

    async def test_joining_a_new_server_registers_existing_bridge_commands(self):
        native = FakeMatadorBot("token")
        native.cache.servers = {
            "server-one": {"id": "server-one", "name": "One", "channels": []}
        }
        bot = commands.Bot("!", _native_factory=lambda token, **opts: native)

        @bot.tree.command(name="hello", description="Say hello")
        async def hello(interaction: discord.Interaction):
            await interaction.response.send_message("hi")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        await bot.start("token")
        self.assertEqual([fields["server"] for _, fields in native.commands.created], ["server-one"])

        joined = {"id": "server-two", "name": "Two", "channels": []}
        native.cache.servers["server-two"] = joined
        await native.handlers["SERVER_CREATE"](joined)

        self.assertEqual(
            [fields["server"] for _, fields in native.commands.created],
            ["server-one", "server-two"],
        )
        self.assertEqual({guild.id for guild in bot.guilds}, {"server-one", "server-two"})

    async def test_app_command_sync_targets_multiple_servers_without_cross_scope_conflicts(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot(
            "!",
            test_servers=["server-one", "server-two"],
            shard=(0, 2),
            _native_factory=factory,
        )

        @bot.tree.command(name="status", description="Show bot status")
        async def status(interaction: discord.Interaction):
            await interaction.response.send_message("ready")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        await bot.start("token")

        native = natives[0]
        self.assertEqual(native.options["shard"], (0, 2))
        self.assertNotIn("test_server", native.options)
        self.assertEqual(
            [fields["server"] for _, fields in native.commands.created],
            ["server-one", "server-two"],
        )
        self.assertEqual(
            [fields["name"] for _, fields in native.commands.created],
            ["status", "status"],
        )
        self.assertEqual(len([key for key in native.handlers if key == ("command", "status")]), 1)

    async def test_app_command_sync_rejects_servers_outside_the_allowlist(self):
        bot = commands.Bot(
            "!",
            test_servers=["server-one"],
            _native_factory=lambda token, **opts: FakeMatadorBot(token, **opts),
        )

        @bot.tree.command(name="status", description="Show bot status")
        async def status(interaction: discord.Interaction):
            await interaction.response.send_message("ready")

        async def setup_hook():
            await bot.tree.sync(guilds=["server-one", "server-two"])

        bot.setup_hook = setup_hook
        with self.assertRaises(BridgeCompatibilityError):
            await bot.start("token")
        self.assertEqual(bot._native.commands.created, [])

    async def test_nonzero_shards_register_local_handlers_without_remote_sync(self):
        bot = commands.Bot(
            "!",
            test_servers=["server-one"],
            shard=(1, 2),
            _native_factory=lambda token, **opts: FakeMatadorBot(token, **opts),
        )

        @bot.tree.command(name="status", description="Show bot status")
        async def status(interaction: discord.Interaction):
            await interaction.response.send_message("ready")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        await bot.start("token")
        self.assertEqual(bot._native.commands.created, [])
        self.assertIn(("command", "status"), bot._native.handlers)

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

    async def test_app_command_sync_waits_for_a_server_and_never_uses_global_scope(self):
        bot = commands.Bot("!", _native_factory=lambda token, **opts: FakeMatadorBot(token, **opts))

        @bot.tree.command(name="hello", description="Say hello")
        async def hello(interaction: discord.Interaction):
            await interaction.response.send_message("hi")

        async def setup_hook():
            await bot.tree.sync()

        bot.setup_hook = setup_hook
        await bot.start("token")
        self.assertEqual(bot._native.commands.created, [])
        self.assertIs(bot._pending_app_command_tree, bot.tree)

        joined = {"id": "joined-server", "name": "Joined", "channels": []}
        bot._native.cache.servers["joined-server"] = joined
        await bot._native.handlers["SERVER_CREATE"](joined)
        self.assertEqual(
            [fields["server"] for _, fields in bot._native.commands.created],
            ["joined-server"],
        )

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


    async def test_persistent_view_buttons_and_single_select_menus_map_to_matador(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot("!", _native_factory=factory)
        view = discord.ui.View(timeout=None)
        seen = []

        async def clicked(interaction, button):
            seen.append(("button", button.custom_id))
            await interaction.response.send_message("button clicked")

        async def selected(interaction, select):
            seen.append(("menu", select.values))
            await interaction.response.send_message("menu selected")

        view.add_item(discord.ui.Button(
            label="Confirm",
            style=discord.ui.ButtonStyle.primary,
            custom_id="confirm",
            callback=clicked,
        ))
        view.add_item(discord.ui.Select(
            placeholder="Choose",
            custom_id="choose",
            options=[
                discord.ui.SelectOption(label="One", value="one"),
                discord.ui.SelectOption(label="Two", value="two"),
            ],
            callback=selected,
        ))

        await bot.start("token")
        payload = bot._message_fields("Choose an option", view=view)
        self.assertEqual(payload["buttons"], [{"id": "confirm", "label": "Confirm", "main": True}])
        self.assertEqual(
            payload["menus"],
            [{
                "id": "choose",
                "hint": "Choose",
                "choices": [{"label": "One", "value": "one"}, {"label": "Two", "value": "two"}],
            }],
        )
        self.assertIn(("button", "confirm"), natives[0].handlers)
        self.assertIn(("menu", "choose"), natives[0].handlers)

        button_interaction = FakeMatadorInteraction()
        await natives[0].handlers[("button", "confirm")](button_interaction)
        menu_interaction = FakeMatadorInteraction()
        menu_interaction.values = ["two"]
        await natives[0].handlers[("menu", "choose")](menu_interaction)
        self.assertEqual(seen, [("button", "confirm"), ("menu", ["two"])])
        self.assertEqual(button_interaction.answers, [("reply", {"content": "button clicked"})])
        self.assertEqual(menu_interaction.answers, [("reply", {"content": "menu selected"})])

    def test_non_persistent_view_is_rejected_instead_of_ignoring_timeout(self):
        view = discord.ui.View()
        view.add_item(discord.ui.Button(label="Okay", custom_id="okay", callback=lambda *_: None))
        bot = commands.Bot("!", _native_factory=lambda *_args, **_kwargs: None)
        with self.assertRaises(ValueError):
            bot._message_fields("Choose", view=view)


    async def test_decorated_view_callbacks_can_be_registered_during_setup_hook(self):
        natives = []

        def factory(token, **options):
            native = FakeMatadorBot(token, **options)
            natives.append(native)
            return native

        bot = commands.Bot("!", _native_factory=factory)
        invoked = []

        class PersistentView(discord.ui.View):
            def __init__(self):
                super().__init__(timeout=None)

            @discord.ui.button(
                label="Approve",
                style=discord.ui.ButtonStyle.primary,
                custom_id="persistent:approve",
            )
            async def approve(self, interaction, button):
                invoked.append(button.custom_id)
                await interaction.response.send_message("Approved.")

            @discord.ui.select(
                placeholder="Pick one",
                custom_id="persistent:pick",
                options=[
                    discord.ui.SelectOption(label="A", value="a"),
                    discord.ui.SelectOption(label="B", value="b"),
                ],
            )
            async def pick(self, interaction, select):
                invoked.extend(select.values)
                await interaction.response.send_message("Picked.")

        view = PersistentView()

        async def setup_hook():
            bot.add_view(view)

        bot.setup_hook = setup_hook
        await bot.start("token")
        self.assertIn(("button", "persistent:approve"), natives[0].handlers)
        self.assertIn(("menu", "persistent:pick"), natives[0].handlers)

        click = FakeMatadorInteraction()
        await natives[0].handlers[("button", "persistent:approve")](click)
        choose = FakeMatadorInteraction()
        choose.values = ["b"]
        await natives[0].handlers[("menu", "persistent:pick")](choose)
        self.assertEqual(invoked, ["persistent:approve", "b"])


    def test_app_command_schema_handles_optional_scalar_options_and_choices(self):
        bot = commands.Bot("!", test_server="test-server", _native_factory=lambda *_args, **_kwargs: None)

        @bot.tree.command(name="configure", description="Configure the bot")
        @discord.app_commands.choices(
            mode=[
                discord.app_commands.Choice(name="Quiet", value="quiet"),
                discord.app_commands.Choice(name="Loud", value="loud"),
            ]
        )
        async def configure(interaction: discord.Interaction, count: int | None = None, mode: str = "quiet"):
            return None

        definition = bot.tree.get_command("configure").to_matador()
        self.assertEqual(
            definition["options"],
            [
                {"name": "count", "about": "count", "kind": "number", "required": False},
                {
                    "name": "mode",
                    "about": "mode",
                    "kind": "text",
                    "required": False,
                    "choices": [
                        {"name": "Quiet", "value": "quiet"},
                        {"name": "Loud", "value": "loud"},
                    ],
                },
            ],
        )

    def test_persistent_views_reject_generated_custom_ids(self):
        view = discord.ui.View(timeout=None)
        view.add_item(discord.ui.Button(
            label="No stable ID",
            callback=lambda *_: None,
        ))
        with self.assertRaises(ValueError):
            view.to_matador()

    def test_select_option_descriptions_are_not_silently_dropped(self):
        with self.assertRaises(ValueError):
            discord.ui.SelectOption(label="First", value="first", description="Not portable")
