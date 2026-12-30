# Integration and migration

## Install

The public registry release is not published yet. For local development, install from a checkout:

~~~bash
npm install ./path/to/bixie-bridge
python -m pip install ./path/to/bixie-bridge
~~~

Requirements: Node.js 22+ and Python 3.11+.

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
~~~

The current CLI is read-only. It does not execute the inspected project, install dependencies, rewrite files or connect to a platform. Review its report before any future migration operation.

## JavaScript compatibility facade

The initial discord.js-shaped surface is imported from bixie-bridge/discord. It requires a driver object with connect, request and optional disconnect methods.

~~~js
import { Client, GatewayIntentBits, CallbackDriver } from "bixie-bridge/discord";

const driver = new CallbackDriver({
  platform: "matador",
  capabilities: ["messages.create"],
  connect: async ({ token, emit }) => {
    // Authenticate through the real Matador client and normalize its events.
    await connectMatador({ token, emit });
  },
  request: (operation, payload) => callMatador(operation, payload)
});

const client = new Client({
  driver,
  intents: [GatewayIntentBits.GuildMessages]
});
~~~

connectMatador and callMatador are host-provided placeholders, not Bridge exports. There is no production Matador driver in the current package version.

The facade currently covers a limited set of client, message, channel, guild, interaction-response, collection and builder operations. It is not a full drop-in replacement for all discord.js APIs.

## Existing event adapters

The generic BridgeAdapter is available in JavaScript and Python. Hosts provide:
- resolveTarget(source, event): find the linked destination resource;
- translate(event, target): convert the normalized event;
- deliver(context): make the native destination API call.

Optional callbacks provide echo filtering, durable duplicate detection, checkpoint persistence and warning reporting.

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
