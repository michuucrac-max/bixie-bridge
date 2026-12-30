# Migration and API compatibility

Bixie Bridge is being developed as a bot portability toolkit. The goal is to let a bot keep as much of its original application logic as possible while Bridge presents a source-compatible API and delegates supported operations to a driver for the destination platform.

This is different from synchronising two running bots. A migrated bot should run against one selected destination platform; it should not need a second bot process merely to translate messages.

## Current implementation status

The current compatibility milestone includes:
- non-destructive multi-server command registration for explicit Matador server scopes;
- Python sharding passthrough with shard-zero-only application command sync;

- a read-only project scanner and migration preflight report;
- a JavaScript compatibility facade for an initial subset of discord.js;
- an initial JavaScript Matador REST/Gateway driver;
- basic message, card/embed, button/menu, channel, role, interaction and command translations;
- basic slash-command builders and an environment-selected Matador driver.
- a callback driver contract for custom integrations.

The Matador driver has mocked-transport tests, not live end-to-end validation against a real bot account. It does not yet cover the whole discord.js API, file transfers, voice, webhooks, complete component semantics or all permission operations. The inverse Matador-Python-to-Discord facade and a native Discord destination driver are still roadmap work. The scanner does not rewrite source files.

## Inspect a bot

~~~bash
npx bixie-bridge inspect .
npx bixie-bridge inspect . --json --report bridge-report.json
~~~

Run a directional preflight:

~~~bash
npx bixie-bridge migrate --from discord --to matador .
npx bixie-bridge migrate --from discord --to matador . --apply
npx bixie-bridge migrate --from matador --to discord .
~~~

The default migrate command is read-only. It identifies SDK usage and classifies features as partial, review-required or unsupported. The opt-in `--apply` mode currently prepares JavaScript Discord.js -> Matator projects by backing up changed files, rewriting supported imports and updating package.json. It does not install dependencies, execute the bot, edit .env secrets or update lockfiles.

## JavaScript compatibility surface

The package exposes an initial Discord.js-shaped facade at `bixie-bridge/discord`. It includes a limited Client, event, message, channel, guild, collection, builder and interaction surface. It is not a drop-in replacement for all discord.js APIs.

### Minimise changes to an existing discord.js bot

A bot using the main `discord.js` package entry point can reduce source changes with an npm alias after the Bridge npm release is available. The `--apply` preparation instead adds a GitHub dependency and rewrites the supported imports:

~~~json
{
  "dependencies": {
    "discord.js": "npm:bixie-bridge@0.3.0"
  }
}
~~~

Then configure the Matador destination (no server IDs are required):

~~~env
BIXIE_BRIDGE_TARGET=matador

~~~

The existing token environment variable passed to `client.login(...)` must contain the Matador bot token. The variable name and login call can stay unchanged.

~~~js
import { Client, GatewayIntentBits, SlashCommandBuilder } from "discord.js";

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
});

client.on("messageCreate", message => {
  if (message.content === "!ping") message.reply("Pong");
});

await client.login(process.env.DISCORD_TOKEN);

const ping = new SlashCommandBuilder()
  .setName("ping")
  .setDescription("Check the bot");
await client.application.commands.set([ping]);
~~~

For local development before the npm release, import from `bixie-bridge/discord` instead of `discord.js`. The Matador driver is selected automatically when `BIXIE_BRIDGE_TARGET=matador`; explicit construction through `bixie-bridge/matador` is also supported.

The driver uses the optional `ws` dependency for Gateway transport, sends periodic heartbeats and uses the Matador REST API for supported operations. The existing token value is sent only in the Matador REST and Gateway Authorization headers.

Bridge's command sync uses the Matador individual command-creation endpoint. With no server IDs, it discovers every server from Gateway READY, preflights each scope and creates only missing commands. SERVER_CREATE events register the same definitions in newly joined servers. The older `testServerIds` / `MATADOR_TEST_SERVER_IDS` settings remain optional development allow-lists. Global command creation is off unless explicitly enabled.

The driver currently supports the operations listed in [COMPATIBILITY.md](COMPATIBILITY.md). Unsupported operations fail visibly. It sends Gateway heartbeats, retries transient startup failures and reconnects after unexpected Gateway disconnections with capped exponential backoff. It exposes structured logs and lifecycle events.

## Recovery and logging

The JavaScript Matador driver retries transient startup requests, reconnects after unexpected Gateway disconnections with exponential backoff, rebuilds its server/channel cache from READY and rechecks saved commands. Python uses the Matador SDK's reconnecting Gateway loop. Both runtimes report server joins/leaves and command-sync failures. Python event callback exceptions are logged and isolated so one faulty listener does not stop later listeners. JavaScript exposes `disconnect`, `reconnecting`, `reconnected` and `log` client events plus `onLog(entry)`; Python provides `configure_logging("INFO")` and `BIXIE_BRIDGE_LOG_LEVEL`.

## Compatibility and driver rules

- A matching method name does not guarantee matching platform behavior.
- Permission bits must be translated explicitly; never copy a raw bitfield.
- Unsupported event types and operations must fail visibly, not silently succeed.
- Platform-specific features such as voice, files, webhooks, advanced components and scheduled events require dedicated implementations.
- Database access, business logic and platform command registries remain application concerns. Bridge must not merge or overwrite them.

## Python discord.py / Pycord facade

For the initial Matador destination runtime, install Bridge with the optional Matador dependency after removing the original `discord.py` or `py-cord` package (both provide the same top-level `discord` import namespace):

~~~bash
python -m pip uninstall -y discord.py py-cord
python -m pip install ".[matador]"  # from the Bixie Bridge repository root
~~~

A minimal bot keeps its familiar import and command/event pattern:

~~~python
import discord
from discord.ext import commands

intents = discord.Intents.default()
bot = commands.Bot(command_prefix="!", intents=intents)

@bot.event
async def on_ready():
    print("Connected as", bot.user.name)

@bot.command()
async def ping(ctx):
    await ctx.reply("Pong from Matador!")

bot.run("MATADOR_BOT_TOKEN")
~~~

The token must be a Matador bot token. Enable Matador Message Content access in the developer portal for prefix commands. The facade does not translate Discord intent bitfields into Matador portal settings. It also supports a limited flat `app_commands` surface. Register slash commands in `setup_hook` with `await self.tree.sync()`; without an ID list, Bridge queues synchronization until READY and discovers every server the bot has joined. New servers are synced automatically on SERVER_CREATE. Optional `test_servers=[...]` or `MATADOR_TEST_SERVER_IDS` settings are only needed when you deliberately want to restrict a development run. Bridge checks conflicts and creates missing commands individually. Test in disposable servers before switching a real bot.

## Recognised source SDKs

The scanner recognises discord.js, Eris, Discordeno, discord.py, Pycord, Nextcord, Disnake, Hikari, Interactions.py, JDA, Discord4J, Discord.Net, DSharpPlus, DiscordGo, Serenity, Twilight, DiscordPHP and Discordia.

The existing discord.js subset has a JavaScript compatibility facade. An initial Python facade now supports a limited shared discord.py / Pycord surface: Client, prefix commands, READY and message events, simple text messages, replies and embeds. It supports flat slash commands, basic interaction responses, cogs, prefix-command decorators, listeners, async extensions and persistent `discord.ui.View` buttons/single-select menus. Views must use `timeout=None`, provide explicit custom IDs and re-register callbacks with `bot.add_view(view)` in `setup_hook`. Discord-style timeouts, disabled states, multi-select menus, context menus, command groups, task loops, attachments, voice and the full object model remain unsupported. The other SDKs appear in the preflight report for assessment but are not yet executable through Bridge. In particular, the shared Python import name used by discord.py and Pycord cannot identify the distribution on its own; declare the dependency in pyproject.toml or requirements.txt.

See [FRAMEWORKS.md](FRAMEWORKS.md) for the staged adapter plan.

## Migration roadmap

1. Expand the Discord.js-compatible runtime and its tested API surface.
2. Verify the Matador driver in a disposable test server and add the missing operations incrementally.
3. Implement the inverse Matador Python facade and a Discord destination driver.
4. Extend the scanner into a structured migration planner with file-level findings.
5. Add safe, opt-in codemods only for transformations that can be proven mechanical.
6. Test each migration against fixture bots and live disposable servers before calling a capability supported.

The migration tool should prefer a transparent partial migration over silently changing behavior.
