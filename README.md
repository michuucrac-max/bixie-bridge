# Bixie Bridge

**Bixie Bridge is open-source, independent community software. It is not affiliated with, sponsored by, endorsed by, or supported by Discord or Matador.** Their names are used only to identify the platforms supported by this toolkit.

Bixie Bridge is being built to solve a different problem from bot-to-bot synchronisation: **move a bot from one platform to another while keeping as much of its original application code as possible.**

The intended workflow is:

1. Point Bridge at an existing bot project.
2. Let the scanner identify its SDK, API usage and platform-specific features.
3. Choose a destination platform.
4. Use a source-compatible API facade and destination driver to run the bot on that platform.
5. Review features that cannot be translated safely.

Bridge should reduce porting work; it cannot make two platforms identical or promise that every bot will run without changes.

## Current development milestone

The current 0.4.0 source includes:

- A read-only migration preflight CLI that recognises 18 Discord SDKs across eight language families.\n- A multilingual snippet workspace with source-language detection, line numbers, syntax highlighting, expanded editing and side-by-side source/output preview.\n- Initial Nextcord and Disnake Python import-compatibility packages that re-export the tested partial discord.py-shaped facade.\n- Low-level Eris and Discordeno message/event normalizers for applications that provide their own native connectors.
- A JavaScript compatibility facade for an initial subset of the discord.js API.
- An initial Python `discord.py` / Pycord-shaped facade for Client, prefix commands, message events, simple embeds and flat slash commands on Matador.
- An initial Matador REST/Gateway driver for the JavaScript facade.
- Message, simple card/embed, basic button/menu, channel, role, interaction and command-registration translations.
- Slash-command builders and an environment-selected Matator driver, so basic bots can keep their usual Discord.js-shaped imports.
- A callback driver contract for custom or future platform integrations.
- The original bidirectional event protocol, data translators, permission map, identity map and deduplication helpers.
- A callback-driven universal connector runtime with extensible platform identifiers.
- Streaming attachment transfer with file-count and size limits, safe filenames, MIME filters, SHA-256 checks and idempotency keys.
- An installer that generates a separate `bixie-bridge.js` / `bixie-bridge.py` entry file and `bixie-bridge.config.json` manifest.

**Framework catalogue:** Bridge can identify popular source SDKs such as discord.js, Eris, Discordeno, discord.py, Pycord, Nextcord, Disnake, Hikari, Interactions.py, JDA, Discord4J, Discord.Net, DSharpPlus, DiscordGo, Serenity, Twilight, DiscordPHP and Discordia. For all entries except the existing partial discord.js facade, recognition is currently for scanning and migration planning only; dedicated runtime adapters still need to be implemented and tested. See [Framework support](docs/FRAMEWORKS.md).\n\n**Important:** this is an early alpha, not a complete migration engine. The Matador driver has mocked-transport tests, not live end-to-end verification against a real bot account. Full discord.js coverage, automatic source rewriting, voice, advanced interactions, a Matator-Python-to-Discord facade and native file download/upload support in every platform driver are still incomplete. The generic file-transfer engine requires a native connector for each platform. The scanner does not rewrite source files. A report is not proof that a bot can run on the destination.

## Installation

The first public npm and PyPI registry releases have not been published yet.

For local development from a checkout:

**Node.js**
~~~bash
npm install ./path/to/bixie-bridge
~~~

The Matador Gateway driver uses the optional `ws` package, which npm installs as an optional dependency. A custom driver can be used instead.

**Python**
~~~bash
python -m pip install ./path/to/bixie-bridge
~~~

Requirements: Node.js 22+ and Python 3.11+.

## Create the separate Bridge file

From your bot project's directory, generate the connection manifest and a separate entry file:

~~~bash
npx bixie-bridge install . --from discord --to matador --language javascript
~~~

Use `--language python` or `--language both` as appropriate. The installer creates `bixie-bridge.config.json` and `bixie-bridge.js` / `bixie-bridge.py`. Existing files are preserved; use `--force` only when you intend to replace them. The file can be generated before either platform client is connected.

The generated file is the Bridge entry point, not a bot token or a platform client. Your application passes native source and target connector objects to `createBridge()`, then calls `await bridge.connect()` from the bot process. A connector implements the platform-specific event, resource lookup, message delivery and (when enabled) file download/upload methods. The manifest stores only platform names and transfer limits, never credentials.

For a source checkout, use `node ./src/cli.js install . --from discord --to matador`. For Python, after installing the local package, use `bixie-bridge install . --from discord --to matador`.

## Inspect a bot before migrating

Use the CLI from the bot project directory:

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

The default migrate command is read-only. It scans source files and dependency manifests, then classifies detected features as partial, review-required or unsupported. The opt-in `--apply` mode currently prepares JavaScript Discord.js -> Matator projects: it backs up changed files, rewrites supported imports and updates the package manifest. It does not install packages, execute the bot, touch `.env` secrets or update lockfiles.

See [Migration and API compatibility](docs/MIGRATION.md) for the current contract and limitations.

## JavaScript compatibility facade

The first facade is exposed through the `bixie-bridge/discord` entry point. It provides familiar names for a limited set of discord.js-style APIs, while the destination driver performs the actual platform connection and operations.

### Keep the usual discord.js import

After the npm package is published, a JavaScript project that imports from the main `discord.js` entry point can use an npm alias instead of changing every import:

~~~json
{
  "dependencies": {
    "discord.js": "npm:bixie-bridge@0.4.0"
  }
}
~~~

Select the Matador destination. No server IDs are required: Bridge discovers every server included in the Gateway `READY` payload.

~~~env
BIXIE_BRIDGE_TARGET=matador
~~~

The environment variable already passed to `client.login(...)` must now contain the Matador bot token. Its name in your original code can stay the same; only the secret value changes.

~~~js
import { Client, GatewayIntentBits, SlashCommandBuilder } from "discord.js";

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
});

client.on("messageCreate", async message => {
  if (message.content === "!ping") await message.reply("Pong from Matador.");
});

client.on("interactionCreate", async interaction => {
  if (interaction.isChatInputCommand() && interaction.commandName === "ping") {
    await interaction.reply("Pong from Matator.");
  }
});

await client.login(process.env.DISCORD_TOKEN);

const ping = new SlashCommandBuilder()
  .setName("ping")
  .setDescription("Check that the bot is online");

await client.application.commands.set([ping]);
~~~

This example uses the environment-selected Matador driver; you do not have to construct the driver manually. During local development before the registry release, import from `bixie-bridge/discord` and set `BIXIE_BRIDGE_TARGET=matador`.

The driver connects to the Matador Gateway, sends periodic Gateway heartbeats and uses the Matador REST API for supported operations. It maps text, simple embeds/cards, basic buttons/menus, a limited set of channel and role operations, interactions and command definitions.

**The alias only preserves imports from the package entry points Bridge implements.** Imports from `@discordjs/*`, Discord REST helpers, voice packages, or unimplemented discord.js modules still need adaptation. This is an early compatibility facade, not the full discord.js SDK.

**Multi-server command safety:** `client.application.commands.set([ ... ])` without scope options synchronizes the definitions separately to every server Bridge has discovered from the Gateway. When the bot joins another server, Bridge detects it and registers the same commands there automatically. Each server remains an independent scope. Bridge reads the existing command list, preflights conflicts and creates only missing commands with Matador's individual POST endpoint; it never calls the whole-list replacement endpoint or deletes/overwrites commands. Optional `MATADOR_TEST_SERVER_IDS` / `MATADOR_TEST_SERVER_ID` values restrict sync for development, but are not needed for normal use. Global commands remain disabled unless explicitly enabled.

The Matador reference implementation and API description are community-maintained and may change. The driver is an independent integration, not an official Matador SDK or endorsement.

## What is not mapped yet

The current driver intentionally rejects or reports features it cannot preserve: file/attachment uploads, private interaction follow-ups, voice, webhooks, full permission overwrites, thread operations, complex Discord components, advanced command options and some Discord-only metadata. It does not silently claim these succeeded.

## What the driver is responsible for

A driver owns destination authentication, native event subscriptions, API calls, rate limits, payload conversion and resource validation. Bridge normalizes those operations into the source-compatible facade.

Tokens stay in host configuration and are never placed in Bridge event envelopes or migration reports.

## Python compatibility facade

Bixie Bridge now includes an initial `discord.py` / Pycord-shaped Python facade in the `discord` namespace. It supports basic `Client` / `commands.Bot` lifecycle, event decorators, prefix commands, message send/reply/edit/delete and simple embeds/cards through the Matador Python SDK.

~~~bash
python -m pip uninstall discord.py py-cord
python -m pip install "bixie-bridge[matador]"
~~~

Example:

~~~python
import discord
from discord.ext import commands

bot = commands.Bot(command_prefix="!", intents=discord.Intents.default())

@bot.event
async def on_ready():
    print("Connected as", bot.user.name)

@bot.command()
async def ping(ctx):
    await ctx.reply("Pong from Matador!")

bot.run("MATADOR_BOT_TOKEN")
~~~

From the Bridge repository checkout, run `python -m pip uninstall -y discord.py py-cord` and then `python -m pip install ".[matador]"`. After the PyPI release, the second command can be `python -m pip install "bixie-bridge[matador]"`. The old `discord.py` / `py-cord` package must be removed because both distributions own the same `discord` import namespace. Use a Matador bot token and enable Message Content in the Matador developer portal for prefix commands. `Intents` only preserves familiar source names; it does not configure Matador permissions.

This is an early subset, not full API compatibility. Cogs, prefix-command decorators, listeners and async extensions now have an initial implementation. Views/components, context menus, command groups, attachments, voice and many discord.py APIs remain unsupported and require manual adaptation. Do not run it against a production bot until the migration report and tests have been reviewed.

### Python slash commands

A limited `discord.app_commands` surface supports flat slash commands, string/number/boolean options, optional parameters, basic choices and interaction replies. Register them in `setup_hook`; Bridge queues synchronization until Gateway READY, then creates them in every discovered server. The same command set is kept consistent as new servers join:

~~~python
from discord import app_commands

class MyBot(commands.Bot):
    async def setup_hook(self):
        # No IDs: wait for READY, discover every joined server and sync there.
        await self.tree.sync()

bot = MyBot(command_prefix="!")

@bot.tree.command(name="hello", description="Say hello")
@app_commands.describe(name="Who to greet")
async def hello(interaction: discord.Interaction, name: str):
    await interaction.response.send_message(f"Hello, {name}!")
~~~

By default, slash-command sync discovers every server from Matador's Gateway `READY` cache. A call made in `setup_hook` is queued until that cache is available; the same commands are then created individually in every joined server. When the bot joins another server later, Bridge registers them there too. The Bridge extension `tree.sync(guilds=[...])` can still narrow a sync to servers already discovered by that connection. Optional `test_servers=[...]` and the legacy environment variables remain available as explicit development allow-lists. Bridge checks conflicts before creating anything and never replaces, deletes or overwrites an existing command.

See [discordpy-app-commands.py](examples/discordpy-app-commands.py).

### Multiple servers and sharding

A single Matador bot connection can serve every server it has joined. Bridge keeps the server IDs attached to messages, channels and interactions, and exposes the guild list/cache per running connection. For large deployments, the Python facade forwards Matador's native sharding option:

~~~python
bot = commands.Bot(
    command_prefix="!",
    shard=(0, 4),
)
~~~

Run one process for each shard index, using the same total shard count. Each shard automatically discovers the servers in its Gateway partition and owns its own cache. Every shard registers its local interaction handlers; only shard 0 writes the shared application-command definitions, preventing duplicate registrations. No server ID list is needed.

### Logs and recovery

The JavaScript Matador driver logs connection lifecycle, discovered servers, command sync, API failures and retries. Listen for `disconnect`, `reconnecting`, `reconnected` and `log` events, or supply an `onLog(entry)` callback to `MatadorDriver`. Unexpected Gateway drops reconnect automatically with exponential backoff; startup retries transient Gateway failures, while invalid credentials fail visibly.

Python uses a dedicated `bixie_bridge` logger and logs server discovery, automatic command sync and handler exceptions. It is configured automatically and can be adjusted:

~~~python
from bixie_bridge import configure_logging

configure_logging("DEBUG")
# Or: bot = commands.Bot(command_prefix="!", log_level="INFO")
~~~

The Python Matador SDK also reconnects its Gateway with backoff. A failed event callback is logged without preventing the remaining listeners from running.

### Cogs and extensions

The prefix-command layer also supports basic cogs, listener methods and async extensions:

~~~python
from discord.ext import commands

class UtilityCog(commands.Cog):
    @commands.command()
    async def hello(self, ctx):
        await ctx.send("Hello from a cog!")

    @commands.Cog.listener()
    async def on_ready(self):
        print("Utility cog ready")

async def setup(bot):
    await bot.add_cog(UtilityCog())
~~~

Load and unload extensions with `await bot.load_extension("my_extension")` and `await bot.unload_extension("my_extension")`. Cogs register their own commands/listeners and remove them when unloaded. Advanced discord.py extension features and task loops are not included yet.

### Persistent views, buttons and menus

The initial `discord.ui` layer maps persistent buttons and single-select menus to Matador components:

~~~python
class ConfirmView(discord.ui.View):
    def __init__(self):
        super().__init__(timeout=None)

    @discord.ui.button(label="Confirm", custom_id="bridge:confirm")
    async def confirm(self, interaction, button):
        await interaction.response.send_message("Confirmed.")
~~~

Views must use `timeout=None` and explicit `custom_id` values. Re-register persistent callbacks in `setup_hook` with `bot.add_view(view)` after each restart. Matador has no verified Discord-style timeout lifecycle, disabled-component state or multi-select behavior. Button color/style is reduced to Matador's primary/non-primary flag.

See [discordpy-ui-view.py](examples/discordpy-ui-view.py).

## Diagnostics, queues and permission checks

The operational layer now provides matching JavaScript and Python primitives:

- `driver.diagnostics()` reports live Matator Gateway state, discovered server/channel counts, command-sync status, reconnect counters and recent event/log names. It never returns the bot token or message payloads.
- `bixie-bridge doctor .` runs offline project checks and can write JSON with `--json --report bridge-doctor.json`. It does not claim to inspect a running process.
- `KeyedTaskQueue` keeps delivery work independent by destination server, serializes each server's work, supports priority, optional pacing and bounded pending work.
- `evaluatePermissions(platform, actual, required)` checks an effective permission bitfield supplied by the native SDK. Bridge deliberately does not guess role hierarchy or channel overwrite semantics.
- Lifecycle helpers create protocol events for server changes, member joins/updates/leaves and reaction add/remove. Native Gateway event availability remains platform-dependent.

JavaScript:

~~~js
const report = driver.diagnostics();
const permissionCheck = evaluatePermissions("matador", member.permissions, requiredMask);
console.log(report.connection.status, report.servers.count, permissionCheck.allowed);
~~~

Python:

~~~python
from bixie_bridge import create_diagnostic_report, evaluate_permissions

report = create_diagnostic_report(platform="matador", connected=True, servers=bot.guilds)
check = evaluate_permissions("matador", effective_permissions, required_permissions)
~~~

See [Operations and diagnostics](docs/OPERATIONS.md) for queue behavior, event contracts and limitations.

## Existing event translation layer

The original SDK-neutral event layer remains available for applications that need to translate events between independently running platform clients.

| Component | Purpose |
| --- | --- |
| Versioned JSON protocol | Shared event envelope for JavaScript and Python |
| Permission translator | Explicit Discord ↔ Matador permission-bit mapping |
| Role/channel translators | Supported fields and safe metadata conversion |
| Message translator | Plain text, simple embeds and cards |
| Identity map | Reciprocal IDs for resources that differ between platforms |
| Event deduplicator | In-memory duplicate guard with configurable TTL |
| BridgeAdapter | Validates, maps, translates and delivers through host callbacks |

This low-level event router is a separate capability. It is not the same thing as migrating a whole bot.

## Compatibility rules

- A familiar method name does not guarantee identical platform behavior.
- Permission bit positions must be mapped explicitly; never copy raw bitfields.
- Unsupported operations must fail visibly instead of silently succeeding.
- Voice, files, webhooks, advanced components and platform-only features still need dedicated implementations.
- The migration tool must not overwrite the original project's command registry, primary database or business logic.
- Never run a migrated bot against a live destination before reviewing its preflight report and testing it in a separate environment.

## Independence and separation

- Bixie Bridge is a standalone library and CLI, not a third bot.
- Bixie Discord and Bixie Matador remain separate applications unless a maintainer deliberately migrates one of them.
- Platform command registries, credentials and primary storage are not automatically merged.
- Bridge does not need a Git submodule or copied source tree inside host repositories.

## Development

Run from the repository root:

~~~bash
npm run check
npm test
python -m unittest discover -s python/tests -v
~~~

Documentation:
- [Architecture](docs/ARCHITECTURE.md)
- [Migration and API compatibility](docs/MIGRATION.md)
- [Installation and integration](docs/INTEGRATION.md)
- [Compatibility matrix](docs/COMPATIBILITY.md)
- [Source SDK adapters](docs/SOURCE_ADAPTERS.md)\n- [Versions and toolchains](docs/VERSIONS.md)\n- [Framework support](docs/FRAMEWORKS.md)
- [Event schema](protocol/v1/event.schema.json)

## Credits

**credits to nachikiu and ellie** — contributor attribution is recorded in [CREDITS.md](CREDITS.md), package metadata and relevant source modules. It is intentionally not a hidden runtime switch.

## License

MIT. See [LICENSE](LICENSE).


## Translation and adapter boundaries

The newly added adapters are deliberately scoped. Eris and Discordeno adapters normalize selected message models and validated Bridge event envelopes; they do not supply native Gateway clients or complete source SDK replacements. Nextcord and Disnake import packages expose the partial Python facade and do not implement every SDK-specific API. Language detection is available for 15 source formats, but it is not a promise that every detected language can be migrated.

For the exact supported surface and limitations, see [Framework support](docs/FRAMEWORKS.md), [Compatibility matrix](docs/COMPATIBILITY.md) and [Web workspace guide](docs/WEB.md).

## Web workspace

Bixie Bridge includes a small web workspace for private ZIP-based project analysis:

- Start it with `npm run start:web` (Node.js 22+; listens on `0.0.0.0` and `PORT`).
- Uploads are temporary and session-based; the service does not execute submitted project code.
- Known secret files such as `.env`, private keys and package authentication files are excluded from the output ZIP. Users must still remove secrets embedded in source or other files before uploading.
- The first automatic preparation is limited to supported discord.js -> Matator import and manifest updates. It is not a complete API translator; every generated diff must be reviewed and the result tested separately.

Deployment and hosting notes: [Web workspace guide](docs/WEB.md).
