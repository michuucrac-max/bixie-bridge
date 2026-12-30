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

The current 0.2.0 source introduces the foundation for that direction:

- A read-only migration preflight CLI.
- A JavaScript compatibility facade for an initial subset of the discord.js API.
- A callback-based driver contract for platform-specific SDK/API implementations.
- Basic compatibility wrappers for a client, messages, channels, guilds, collections and embed/button/action-row builders.
- The existing bidirectional event protocol, data translators, permission map, identity map and deduplication helpers.

**Important:** the compatibility runtime is an early foundation, not a complete migration engine. A production Matador driver, full discord.js coverage and the reverse Matador-Python-to-Discord runtime are not implemented yet. The scanner does not rewrite source files. A report is not proof that a bot can run on the destination.

## Installation

The first public npm and PyPI registry releases have not been published yet.

For local development from a checkout:

**Node.js**
~~~bash
npm install ./path/to/bixie-bridge
~~~

**Python**
~~~bash
python -m pip install ./path/to/bixie-bridge
~~~

Requirements: Node.js 22+ and Python 3.11+.

## Inspect a bot before migrating

Use the CLI from the bot project directory:

~~~bash
npx bixie-bridge inspect .
npx bixie-bridge inspect . --json --report bridge-report.json
~~~

Run a directional preflight:

~~~bash
npx bixie-bridge migrate --from discord --to matador .
npx bixie-bridge migrate --from matador --to discord .
~~~

The current migrate command is deliberately read-only. It scans source files and dependency manifests, then classifies detected features as partial, review-required or unsupported. It does not install packages, edit manifests, rewrite files or execute the bot.

See [Migration and API compatibility](docs/MIGRATION.md) for the current contract and limitations.

## JavaScript compatibility facade

The first facade is exposed through the bixie-bridge/discord entry point. It provides familiar names for a limited set of discord.js-style APIs, while the supplied driver performs actual platform connections and operations.

~~~js
import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  CallbackDriver
} from "bixie-bridge/discord";

const driver = new CallbackDriver({
  platform: "matador",
  capabilities: ["messages.create"],
  connect: async ({ token, emit }) => {
    // Connect through a real Matador driver and normalize native events
    // before forwarding them to emit("messageCreate", message).
    await connectToMatador({ token, emit });
  },
  request: async (operation, payload) => {
    // Delegate supported operations to the native Matador driver.
    return requestMatador(operation, payload);
  }
});

const client = new Client({
  driver,
  intents: [GatewayIntentBits.GuildMessages]
});

client.on("messageCreate", async message => {
  const embed = new EmbedBuilder()
    .setTitle("Received")
    .setDescription(message.content);
  await message.channel.send({ embeds: [embed] });
});

await client.login(process.env.MATADOR_TOKEN);
~~~

connectToMatador and requestMatador above are illustrative host functions, not Bridge exports. They must be implemented by a real platform driver. Until that driver exists, this snippet describes the driver boundary and is not a ready-to-run Matador connection.

## What the driver is responsible for

A driver owns the destination platform's native SDK client, credentials, event subscriptions, API calls and rate limits. It normalizes native events into the source-compatible shape expected by the facade and performs requests such as message creation or channel lookup.

Bridge never fabricates an endpoint, assumes two APIs behave alike, or stores platform tokens in event payloads.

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
- Voice, webhooks, advanced components, scheduled events and platform-only features need dedicated implementations.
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
- [Event schema](protocol/v1/event.schema.json)

## License

MIT. See [LICENSE](LICENSE).
