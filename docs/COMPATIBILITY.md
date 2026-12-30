# Compatibility matrix

This matrix describes the current Bridge v1 conversion layer. A mapping does not mean a live host adapter has already been connected to a production bot. Platform API calls, ID lookup and delivery remain host responsibilities.

## Roles

| Discord field | Matador field | Notes |
| --- | --- | --- |
| `name` | `name` | Bounded by a platform-safe name limit. |
| `permissions` | `permissions` | Explicit bit table; unmapped bits are returned in metadata. |
| `color` | `color` | Decimal RGB becomes a six-digit hexadecimal colour. |
| `hoist` | `hoist` | Boolean mapping. |
| `mentionable` | `mentionable` | Boolean mapping. |
| `position` | Separate reorder operation | Metadata only; it is not a role-create field. |
| `managed` | No equivalent | Managed Discord roles are platform-owned and must not be created as ordinary Matador roles. |

Both JavaScript and Python runtimes expose role conversion functions.

## Channel kinds

| Discord channel type | Matador kind | Status |
| ---: | --- | --- |
| 0 — text | `text` | Supported kind conversion |
| 2 — voice | `voice` | Supported kind conversion |
| 4 — category | `category` | Supported kind conversion |
| 5 — announcement | `announcement` | Supported kind conversion |
| 13 — stage | `stage` | Supported kind conversion |
| 15 — forum | `forum` | Converted to forum |
| 16 — media | `forum` | Downgraded to forum; media-specific settings are not preserved |
| Other | — | Unsupported |

Channel-create payloads currently contain the channel name and kind. Parent/category IDs and positions are metadata until the host adapter resolves linked destination IDs and invokes the platform's reorder operation. Topics, slow mode, per-channel limits and platform-specific settings are not silently fabricated.

Both runtimes expose channel conversion functions.

## Messages and cards

| Discord | Matador | Notes |
| --- | --- | --- |
| Message text | Card text | Wrapped in a simple card with the author's display name as title. |
| Embed title | Card title | Up to the supported title limit. |
| Embed description | Card text | Text is bounded before conversion. |
| Embed colour | Card colour | RGB integer to hex. |
| Embed fields | Card fields | Up to 25 simple name/value fields. |
| Attachments | — | Not copied by the first translator. |
| Stickers | — | Not copied. |
| Embed images, video, author/footer icons and URLs | — | Warning returned; no claim of asset transfer. |
| Matador cards | Discord embeds | Title, text, colour and simple fields only. |
| Matador components and attachments | — | Warning returned. |

Message translation is available in both JavaScript and Python.

## Permissions

The current table mirrors the explicit mapping used by the Bixie Matator Discord structure importer. It is intentionally conservative. New permissions must be added only after the Matador SDK/API documentation and test-server behaviour confirm an equivalent.

The shared source is [permissions.v1.json](../python/bixie_bridge/data/permissions.v1.json).

| Capability | Discord bit | Matador bit |
| --- | ---: | ---: |
| Administrator / Admin | 3 | 0 |
| Manage server | 5 | 1 |
| Manage roles | 28 | 2 |
| Manage channels | 4 | 3 |
| Create invites | 0 | 4 |
| Kick members | 1 | 5 |
| Ban members | 2 | 6 |
| Moderate members / Time out members | 40 | 7 |
| View channel | 10 | 10 |
| Send messages | 11 | 11 |
| Manage messages | 13 | 13 |
| Connect | 20 | 20 |
| Speak | 21 | 21 |

Discord and Matador permission bitfields are decimal strings. Use BigInt in JavaScript and Python integers; do not convert them through floating-point numbers.

The current mapping intentionally does not map every possible permission. Unmapped bits are returned as warnings. A permission that is not supported on the destination must never be replaced with a broader permission. Matador bit 12 remains unmapped in the current permission translator.

## Adapter support

Both language runtimes include an SDK-neutral `BridgeAdapter` with the same pipeline:

- Validate event envelopes and source platform.
- Run an optional origin/echo guard.
- Check persistent and in-memory event de-duplication.
- Resolve a destination ID through a host callback.
- Invoke a host-supplied translator and delivery callback.
- Report unsupported fields.
- Leave a delivered event in the local de-duplication cache if durable checkpoint saving fails, avoiding an immediate duplicate send.

The host remains responsible for durable checkpoints and reconciliation after a failed storage write.

For `message.created` events, the source resource is a message and the normal target resource is a channel. For message updates/deletions, the host may need to resolve a mapped destination message and its channel.

## Not yet synchronised

The first release does not automatically synchronise:
- member creation, profile changes or member role assignments;
- role assignments for users;
- member-specific channel overwrites;
- message reactions, threads or message history;
- voice state, calls or stage sessions;
- moderation actions;
- webhooks, scheduled events or platform automations;
- attachment, sticker or media-file binary transfer.

Each needs a dedicated identity, permission and failure model before it can be enabled.
