# Integration and migration

## Install

The public registry release is not published yet. For local development, install from a checkout:

~~~bash
npm install ./path/to/bixie-bridge
python -m pip install ./path/to/bixie-bridge
~~~

Requirements: Node.js 22+ and Python 3.11+.

## Generate the separate Bridge entry file

Run the installer from the bot project directory:

~~~bash
npx bixie-bridge install . --from discord --to matador --language javascript
~~~

The generated files are `bixie-bridge.config.json` and `bixie-bridge.js`. Use `--language python` or `--language both` to generate the corresponding Python entry point. Existing files are preserved unless `--force` is explicitly passed. You can generate the manifest before the bot connects.

Import `createBridge()` from the generated entry file, pass the native source and target connector objects and call `await bridge.connect()` inside the bot process. The source connector implements `connect({ onEvent })`, `disconnect()` and `downloadAttachment()`; the target implements `connect()`, `disconnect()`, `resolveTarget()`, `translate()`, `deliver()` and `uploadAttachment()`. File methods are required while the manifest has attachments enabled. The config contains platform identifiers and file limits only. Store all tokens in environment variables or a secret manager.

Example:

~~~js
import { createBridge } from "./bixie-bridge.js";
import { sourceDriver, targetDriver } from "./platform-drivers.js";

const bridge = createBridge({ source: sourceDriver, target: targetDriver });
await bridge.connect();
~~~

The runtime is transport-neutral, not magically connected to every service. A new platform needs a connector implementing its native API. The built-in Matador driver does not yet provide a verified native attachment uploader.

## Choose the correct Bridge feature

Bridge now has two related but distinct capabilities:

1. **Bot portability runtime:** keeps a source-compatible API in the bot and delegates supported operations to a destination platform driver. This is the migration direction described in [MIGRATION.md](MIGRATION.md).
2. **Event translation adapter:** forwards normalized events between two already-running platform clients. This lower-level adapter is useful for synchronisation, not whole-bot migration.

Do not confuse a successful event translation with a completed bot migration.

## Migration preflight

From the existing bot's project folder:

~~~bash
npx bixie-bridge inspect .
npx bixie-bridge inspect . --json --report bridge-report.json
npx bixie-bridge migrate --from discord --to matador .
npx bixie-bridge migrate --from discord --to matador . --apply
~~~

The default CLI mode is read-only. The opt-in `--apply` mode currently prepares Node.js Discord.js -> Matator projects: it backs up the changed source files and package.json, rewrites only supported package imports, adds the Bridge GitHub dependency and creates `.env.bridge.example` if it does not already exist. It does not execute the inspected project, install dependencies, edit `.env`, update lockfiles or connect to a platform.

## JavaScript compatibility facade

The initial discord.js-shaped surface is imported from `bixie-bridge/discord`. A Matador driver can be provided explicitly or selected from the environment:

~~~env
BIXIE_BRIDGE_TARGET=matador
MATADOR_TEST_SERVER_IDS=server-id-one,server-id-two
~~~

~~~js
import { Client, GatewayIntentBits } from "bixie-bridge/discord";

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
});

await client.login(process.env.MATADOR_TOKEN);
~~~

For a smaller source diff after the npm package is published, a project's dependency can alias `discord.js` to `bixie-bridge`. The package root re-exports the initial compatibility API and the `discord.js/builders` subpath is provided. The existing login call stays the same, but the token supplied there must be a Matador bot token.

The Matador driver connects through the native Gateway and REST API, sends periodic heartbeat pings and implements the operations listed in [COMPATIBILITY.md](COMPATIBILITY.md). It can target several server scopes for command creation. Commands are added individually after a read-only preflight; no whole-list replacement or deletion is performed. It has mock-transport tests; live account testing remains outstanding. It is not a full drop-in replacement for all discord.js APIs, and imports from `@discordjs/*` packages are not automatically aliased.

## Automatic server discovery

A server allow-list is optional. The Matador Gateway READY event supplies the servers visible to the bot; Bridge caches them automatically and uses that set when `client.application.commands.set([...])` or Python `await bot.tree.sync()` is called without IDs. A later SERVER_CREATE event adds the new server and triggers command registration there. The legacy `MATADOR_TEST_SERVER_ID(S)` variables and Python `test_servers=[...]` option remain available to narrow a development run.

Unexpected JavaScript Gateway drops reconnect with exponential backoff. Python delegates Gateway reconnection to the Matador SDK. Set `BIXIE_BRIDGE_LOG_LEVEL=DEBUG` for detailed Python diagnostics; JavaScript accepts an `onLog(entry)` callback and emits lifecycle logs/events.

## Existing event adapters

The generic BridgeAdapter is available in JavaScript and Python. Hosts provide:
- resolveTarget(source, event): find the linked destination resource;
- translate(event, target): convert the normalized event;
- deliver(context): make the native destination API call.

Optional callbacks provide echo filtering, durable duplicate detection, checkpoint persistence and warning reporting.

## Multiple servers

A single Matador bot connection can receive events from all servers the bot has joined. Set a comma-separated allow-list with `MATADOR_TEST_SERVER_IDS`; the legacy single-server `MATADOR_TEST_SERVER_ID` is still accepted. Python applications can use `test_servers=[...]` and Matador's native `shard=(index, total)` option to split a large bot across processes. Each shard owns only its local cache; only shard 0 should run Bridge command synchronization.

The existing examples remain focused on message translation:

- [Discord.js to Matator](../examples/bixie-discord-to-matador.js)
- [Matator to Discord](../examples/matator-to-discord.py)

## Separate processes and storage ownership

If two platform clients run in separate processes, they need an authenticated transport to exchange event envelopes. Bridge does not launch a relay, daemon, web server or queue.

Keep platform responsibilities separate:
- Each platform owns its native client, credentials and command registration.
- Each host keeps its own primary database and logs.
- Bridge does not merge or replace command registries or primary storage.
- Tokens stay in host secret management and never enter Bridge event payloads.

## Production safeguards

1. Test in a dedicated destination server before enabling live writes.
2. Keep an explicit allow-list of destination servers and resources.
3. Validate resource IDs and native permissions before each write.
4. Report unsupported fields and operations; never silently pretend they worked.
5. Do not retry non-idempotent actions blindly.
6. Do not infer deletions from incomplete source snapshots.
7. Preserve the source project and keep a rollback copy before future codemods.
8. Require explicit user confirmation before any future automated rewrite or live migration.
