# Architecture

## Product goal

Bixie Bridge is a bot portability toolkit. Its primary goal is to let an existing bot run on another supported platform while retaining as much of its original application code as possible.

This is not achieved by simply forwarding messages between two bots. The migration runtime needs to present the source SDK's familiar API, then delegate each supported operation to a destination-specific driver.

## Main execution pipeline

~~~text
Existing bot application
        |
        v
Source-compatible API facade
        |
        v
Bridge compatibility runtime
        |
        v
Destination platform driver
        |
        v
Native destination SDK / API
~~~

The source bot's business rules should remain in the application. Bridge is responsible for adapting platform concepts, events, payloads and supported operations.

## Core responsibilities

### Compatibility runtime

- exposes a documented subset of the source platform API;
- normalizes platform objects into stable runtime objects;
- maps supported operations to driver requests;
- reports unsupported capabilities explicitly;
- applies safe payload conversion and validation;
- keeps the source-facing API independent of destination SDK details.

### Platform drivers

Each driver owns:
- native SDK client or authenticated API transport;
- credentials and connection lifecycle;
- event subscriptions and reconnection behavior;
- conversion between native event objects and the compatibility facade;
- destination API operations and rate limits;
- native permission checks and resource validation.

The driver must not claim support for an operation it cannot perform.

### Migration analyzer

The CLI scans a project without executing it. It identifies SDK imports, dependency declarations and common API usage patterns, then classifies findings as partial, review-required or unsupported.

The current scanner is a preflight tool only. It does not rewrite source code or prove runtime compatibility.

### Event translation layer

The existing protocol remains useful for cross-process event delivery and for applications that intentionally run independent clients on both platforms. It provides:
- a versioned JSON event envelope;
- role, channel, permission and message translators;
- identity mapping helpers;
- duplicate detection and host adapter callbacks.

The event router is a low-level feature, not the complete bot migration runtime.

## Runtime contract

The JavaScript facade currently exposes an initial discord.js-shaped surface from bixie-bridge/discord:
- Client, Events, GatewayIntentBits and Partials;
- a Map-based Collection with common helpers;
- wrappers for basic messages, channels and guilds;
- simple EmbedBuilder, ButtonBuilder, ActionRowBuilder and slash/context command builders;
- a Matador REST/Gateway driver selectable through BIXIE_BRIDGE_TARGET=matador;
- CallbackDriver as the custom connection and operation boundary.

The surface is intentionally incomplete. Each new method requires a driver contract, a compatibility note and tests.

The Matador driver is early alpha and has mocked-transport tests, not live account validation. The inverse Matator-Python-to-Discord facade and a native Discord destination driver are roadmap work, not current capabilities.

## Automatic server discovery and recovery

The Matador Gateway READY payload is the source of truth for the servers visible to a bot connection. Bridge builds a server/channel cache from that payload, keeps it current from SERVER_CREATE, SERVER_UPDATE and SERVER_DELETE, and treats the current connection's discovered server set as the default command-sync scope. No manually maintained ID list is required. Each server receives individual command-create calls; a new server is synced when it joins.

The JavaScript driver retries transient startup failures, reconnects after unexpected socket closure with capped exponential backoff, rebuilds its cache on READY and reconciles saved command definitions. Python relies on the Matador SDK's reconnecting Gateway loop and repeats Bridge command synchronization on READY. Retry logic must re-read the existing command list before repeating a write, so a lost HTTP response does not cause duplicate registration.

Operational logs include connection lifecycle, server discovery, sync results and callback errors. One failing event callback must not prevent subsequent callbacks from running. Global command creation is never an automatic fallback when no servers are found.

## Driver request model

A driver has three core responsibilities:
1. connect(context) receives the credential and an event callback.
2. The driver normalizes native events and invokes the callback using documented compatibility event names and payloads.
3. request(operation, payload) performs a supported destination operation and returns a normalized result.

An optional disconnect() closes its native connection and subscriptions.

The driver is the only layer that should know the concrete SDK method names or destination API shape.

## Multi-server and sharding

A destination bot process may receive events for more than one server. Server and channel identifiers remain explicit in event payloads and API operations; command definitions are applied to separately selected server scopes. The runtime must not use one server's cached resources or command registry as a substitute for another server's data.

For large Matador deployments, the Python adapter forwards the native SDK shard tuple. Each shard has its own Gateway connection and cache. All shards register the local handlers for incoming interactions, but Bridge application-command synchronization is restricted to shard 0 so the same command definitions are not posted repeatedly by every process. Sharding changes which servers a process can see; it does not combine caches across processes.

## Data and ownership boundaries

- The original bot retains its application logic and business data.
- A platform driver owns its native client and credentials.
- Bridge does not own a central database or platform account.
- Tokens must never appear in event envelopes, migration reports or source control.
- Host applications retain their own storage and logs.
- A bot migration must not merge Discord and Matador command registries or overwrite either platform's existing storage.

## Platform mappings

A matching property name is not proof of semantic equivalence. Permissions, channels, message components, interaction lifecycles, roles and member hierarchies must have explicit mappings.

Unknown permissions must be surfaced. Unsupported operations must fail visibly. The runtime must not silently grant broader permissions or pretend that a missing destination feature succeeded.

## Event protocol and identity mapping

The event envelope is documented in event.schema.json. It includes a version, event identifier, source resource, event type and normalized payload.

Resource IDs are platform-local. The identity map exists to link corresponding resources without assuming that IDs match.

## Failure handling

- Use stable operation IDs where the destination API supports idempotency.
- Do not retry non-idempotent writes blindly.
- Clear in-memory event deduplication state after a failed delivery when retry is safe.
- Treat a successful platform write followed by a failed local checkpoint as a reconciliation case.
- Do not infer deletions from incomplete source snapshots.
- Keep detailed errors and unsupported capability warnings visible to the bot owner.

## Security

- Keep platform tokens in environment variables or a host secret manager.
- Never ask the migration scanner to execute project code.
- Exclude dependency, build and VCS folders from project scans.
- Require explicit confirmation before any future write-mode codemod or live operation.
- Test in a dedicated destination server before enabling writes in production.

See MIGRATION.md for the current API and CLI status.
