# Operations, diagnostics and lifecycle events

This page documents the operational primitives available in JavaScript and Python. They are additive helpers; they do not turn Bixie Bridge into a full implementation of either platform SDK.

## Runtime diagnostics

The Matador JavaScript driver exposes a live, credential-safe snapshot:

~~~js
const report = client.driver.diagnostics();
console.log(report.connection.status);
console.log(report.servers.count, report.channels.count);
console.log(report.queue);
~~~

The report includes Gateway connection state, known server and channel counts, the most recent event and log labels, command-sync state, retry counters and API-queue depth. It intentionally excludes tokens, authorization headers and message contents.

The SDK-neutral BridgeAdapter.diagnostics() in JavaScript and Python reports its own routing counters and delivery queue. Its connection status is "unknown": the router does not own a platform client or Gateway connection.

### Offline project doctor

Run this from a source checkout:

~~~sh
node ./src/cli.js doctor .
node ./src/cli.js doctor . --json --report bridge-doctor.json
~~~

After the package is installed and its executable is available, the equivalent command is:

~~~sh
bixie-bridge doctor .
~~~

doctor checks the local project directory, package manifests, the declared Node.js engine and whether the Bridge target variable is set in the current CLI process. This is an offline project check. It does not inspect a running bot, authenticate to Matador or Discord, test remote permissions, or verify that a Gateway is reachable.

## Per-server queues and request pacing

KeyedTaskQueue is available in both languages.

JavaScript:

~~~js
import { KeyedTaskQueue } from "bixie-bridge";

const queue = new KeyedTaskQueue({
  minIntervalMs: 100,
  maxPendingPerKey: 500,
  maxPendingTotal: 10000
});

await queue.run("server-123", () => sendMessage());
console.log(queue.snapshot());
~~~

Python:

~~~python
from bixie_bridge import KeyedTaskQueue

queue = KeyedTaskQueue(
    min_interval_seconds=0.1,
    max_pending_per_key=500,
    max_pending_total=10_000,
)
await queue.run("server-123", send_message)
print(queue.snapshot())
~~~

Each key has one active task. Waiting tasks are FIFO at equal priority; a higher priority runs before lower-priority waiting work. Different server keys can run concurrently. The configured queue limits cap waiting work; the currently running task is tracked separately. Pacing is applied between starts for the same key.

BridgeAdapter uses a queue automatically for final delivery, keyed by the resolved destination server_id. MatadorDriver also serializes HTTP requests in per-server buckets (channel requests use the channel's cached server association when available). Application-level and otherwise unscoped endpoints use their own buckets.

These queues are in-memory and are not durable. Pending tasks are lost if the process exits. For work that must survive restarts, use a persistent job queue in the host application and pass deliveries through Bridge only when the job is claimed.

Use queue.close() during controlled shutdown to reject work that has not started. Do not close a shared queue while other features still depend on it.

## Rate limits and retries

The Matador HTTP driver honors Retry-After on HTTP 429 responses, accepting either a delay in seconds or an HTTP date. The cooldown is shared by requests in the same bucket so queued operations do not immediately repeat a request that has just been rate-limited.

Transient GET network failures and GET 5xx responses are retried within the configured retry count. A 429 is retried for any method because the server explicitly rejected the request as rate-limited. Other write-method 5xx responses are not retried automatically: the result may be ambiguous, and blindly repeating a create/delete could duplicate or repeat an operation.

These are bounded client-side protections, not a claim that every server-side rate-limit bucket is known. If an endpoint returns provider-specific bucket headers beyond Retry-After, verify its semantics before implementing additional coordination.

## Permission evaluation

The helpers inspectPermissions / inspect_permissions and evaluatePermissions / evaluate_permissions operate on numeric bitfields.

~~~js
const result = evaluatePermissions(
  "discord",
  nativeEffectivePermissions.bitfield,
  requiredPermissionMask
);
if (!result.allowed) console.log(result.missing);
~~~

The actual value must already be the effective permission bitfield resolved by the native platform SDK. Bridge compares bits and reports unknown bits; it does not compute role hierarchy, administrator shortcuts, channel permission overwrites, membership inheritance or platform-specific resolution rules. Never use a raw role permission mask as if it were an already-resolved member permission result.

Unsupported permission bits remain visible in the result rather than being silently treated as a supported permission.

## Lifecycle events

Protocol v1 now recognizes these additional event types:

- server.created, server.updated, server.deleted
- member.joined, member.updated, member.left, member.roles.updated
- reaction.added, reaction.removed

The JavaScript helpers are serverLifecycleEvent, memberLifecycleEvent and reactionLifecycleEvent; Python exposes server_lifecycle_event, member_lifecycle_event and reaction_lifecycle_event.

The Matador JavaScript driver forwards the corresponding server, channel, role, member and reaction Gateway event names when the remote Gateway sends them. The Python compatibility facade registers listeners for the same event names. Availability still depends on the native SDK and the events actually emitted by the provider; the new protocol helpers do not synthesize missing Gateway data.

For compatibility callbacks where the source only provides the updated object (not both old and new objects), Python exposes explicit on_bridge_* events:

- on_bridge_channel_update
- on_bridge_role_update
- on_bridge_member_update
- on_bridge_member_role_update
- on_bridge_reaction_add
- on_bridge_reaction_remove

These names are deliberate. They avoid pretending that Bridge has a reliable "before" object for discord.py callbacks that require both the before and after states.

The JavaScript facade exports Events.RoleCreate, Events.RoleUpdate, Events.RoleDelete, Events.GuildMemberAdd, Events.GuildMemberUpdate, Events.GuildMemberRemove, Events.MessageReactionAdd and Events.MessageReactionRemove.

## Current compatibility boundaries

The new functionality does not change the project's compatibility limits. Attachment transfer, voice features, webhooks, full Discord permission resolution, every Discord component type, nested slash-command groups and a complete drop-in replacement for discord.py/discord.js remain outside the currently implemented surface. Consult Compatibility for the latest list.

CI exercises mocked driver and compatibility paths. It does not constitute a live end-to-end test against a real Matador bot account or server.
