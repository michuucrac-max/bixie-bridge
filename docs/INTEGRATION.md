# Installation and host integration

## Install the package

Once the first registry release is published:

**Node.js**
```bash
npm install bixie-bridge
```

**Python**
```bash
python -m pip install bixie-bridge
```

The public registry release is still pending. For local development, install from a checkout:

```bash
npm install ./path/to/bixie-bridge
python -m pip install ./path/to/bixie-bridge
```

Requirements:
- Node.js 22+
- Python 3.11+

Bridge has no third-party runtime dependencies.

## What the adapter does

The adapter is not another bot client. It is a small integration layer attached to the existing host:

- listens to native events;
- converts native SDK objects into plain JSON;
- creates or validates Bridge envelopes;
- resolves destination IDs using host-owned storage;
- invokes the appropriate Bridge translator;
- calls a host callback to perform the native API operation;
- reports warnings and stores event receipts.

The generic `BridgeAdapter` is available in both language runtimes. It requires three host callbacks:

| Callback | Purpose |
| --- | --- |
| `resolveTarget(source, event)` | Return the mapped destination server/resource or `null` if no mapping exists |
| `translate(event, target)` | Return a Bridge conversion result |
| `deliver(context)` | Execute the native destination API call using the host's existing client |

Optional callbacks `shouldIgnore`, `hasProcessed`, `recordProcessed` and `onWarnings` provide loop prevention, durable idempotency and warning reporting.

For message creation, the source resource is a message while the target is a channel. The adapter permits a message event to resolve to a destination channel. Other resource types must map to their corresponding resource type.

## Bixie: Discord.js → Matador

Install Bridge in the Bixie Node.js runtime, then import it from the existing Discord bot process. Do not create another Discord client or token.

Working example: [examples/bixie-discord-to-matador.js](../examples/bixie-discord-to-matador.js)

The example uses the existing Discord.js `messageCreate` event and requires two callbacks from the host:

- `resolveMatadorChannel`: look up the destination Matador server/channel IDs in the host's Bridge mapping table;
- `sendMatadorMessage`: use the configured Matador SDK or authenticated transport to deliver the converted cards.

The example deliberately does not invent a Matador SDK method. Connect `sendMatadorMessage` to the API or transport already used by the host.

Example registration:

```js
import { attachBixieDiscordToMatador } from "./examples/bixie-discord-to-matador.js";

const detachBridge = attachBixieDiscordToMatador({
  discordClient: client, // Bixie's existing Discord.js client
  resolveMatadorChannel, // your database lookup
  sendMatadorMessage,    // your native Matador delivery callback
  hasProcessed,          // persistent lookup in Bixie's storage
  recordProcessed,       // save event ID and delivery receipt
  logger: console
});

// Call detachBridge() during a controlled shutdown if needed.
```

## Matator: Matador → Discord

Install Bridge in Matator's Python environment. The example registers an async message callback with Matator's existing event system.

Working example: [examples/matator-to-discord.py](../examples/matator-to-discord.py)

The host provides:
- `register_message_handler`: attach the handler to Matator's native message event;
- `normalize_matador_message`: convert the SDK object into a plain mapping with `id`, `server_id`, `channel_id`, and optional `content`/`cards`;
- `resolve_discord_channel`: look up the mapped Discord server/channel in Matator's own storage;
- `send_discord_message`: use the configured Discord API/transport to deliver the converted payload.

Bridge does not create another Matador client or Discord client.

## Separate processes need a transport

If the Bixie and Matator clients run in different processes, they cannot call one another's in-memory functions. The serialized Bridge envelope must cross a transport that the host operates, such as an existing authenticated API, local IPC, a named pipe, or a message queue.

Bridge itself is not a server, relay, daemon, web API or queue. It does not open ports. If both platform clients are hosted in one process, the host may pass the envelope directly between the adapters.

Do not send bot tokens or other secrets inside Bridge events. Authenticate the transport separately.

## Storage and responsibilities

Keep platform state separate:
- Bixie retains the Discord client, Discord commands, credentials and its primary storage.
- Matator retains the Matador client, Matador commands, credentials and its primary storage.
- Each host keeps its own platform ID links, event checkpoints and delivery receipts.
- Bridge stores no central platform data.

Use a durable processed-event table in the host database. The built-in TTL deduplicator is an in-memory convenience and resets on restart.

## Production safeguards

1. Test in dedicated servers before enabling live writes.
2. Use an explicit allow-list of source-to-destination server/channel links.
3. Validate destination IDs before every API call.
4. Enforce native permissions and role hierarchy at the destination.
5. Mark translated messages to prevent echo loops.
6. Log unsupported fields and permission bits.
7. Do not copy attachments or external media until a separate safe transfer implementation exists.
8. Retry only operations known to be safe and idempotent.
9. Do not delete destination resources from incomplete source snapshots.
10. Keep tokens in the host's secret manager.
