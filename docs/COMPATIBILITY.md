# Compatibility matrix

This document separates the existing data translators from the newer bot portability runtime. A field converter does not automatically mean a complete event handler, command system or production driver exists.

## Migration runtime status

| Area | Current status | Notes |
| --- | --- | --- |
| Project inspection CLI | Available | Read-only scan of supported source files and dependency manifests |
| Migration preflight | Available | Classifies detected features; does not rewrite or execute source |
| JavaScript discord.js-shaped facade | Early subset | Client, events, collections, basic messages/channels/guilds, interactions and simple builders |
| Callback driver contract | Available | Connect, disconnect and operation callbacks; no production Matador driver yet |
| Matador Python compatibility facade | Not implemented | Planned reverse-direction runtime |
| Production Discord destination driver | Not implemented | Requires native SDK integration and end-to-end testing |
| Production Matador destination driver | Not implemented | Requires native SDK/API integration and end-to-end testing |
| Automatic source rewriting | Not implemented | Future codemods must be opt-in and limited to mechanical changes |

## Runtime API coverage

| API area | Current facade | Status |
| --- | --- | --- |
| Client construction and login lifecycle | Client with explicit driver | Partial |
| Client ready and message event dispatch | Basic normalized events | Partial |
| Collection cache helpers | Collection | Partial |
| Text message send/reply/edit/delete | Driver operation contract and message wrapper | Partial |
| Channel fetch/create/update/delete | Basic wrappers and driver operation contract | Partial |
| Guild fetch and basic channel/role creation | Basic wrappers and driver operation contract | Partial |
| Simple embeds | Title, description, colour, URL, timestamp, author, footer, image, thumbnail and fields | Partial |
| Buttons and action rows | Basic JSON builders only | Review required; destination support is not implemented |
| Interaction events and responses | Basic option getters, reply/defer/edit/follow-up methods | Partial; semantics depend on the destination driver |
| Application command manager | Basic set/fetch dispatch surface | Partial; native command schemas and registration are driver-specific |
| Slash command builders and full interaction lifecycle | Not implemented | Not supported yet |
| Voice, audio and stage sessions | Not implemented | Unsupported |
| Webhooks | Not implemented | Unsupported |
| Full permissions and overwrite semantics | Translator exists, runtime integration incomplete | Review required |

The facade and driver contract are not a drop-in replacement for every discord.js class or method.

## Existing data translators

### Roles

| Discord field | Matador field | Notes |
| --- | --- | --- |
| name | name | Bounded by a platform-safe name limit. |
| permissions | permissions | Explicit bit table; unmapped bits are returned in metadata. |
| color | color | Decimal RGB becomes a six-digit hexadecimal colour. |
| hoist | hoist | Boolean mapping. |
| mentionable | mentionable | Boolean mapping. |
| position | Separate reorder operation | Metadata only; not a role-create field. |
| managed | No equivalent | Managed Discord roles are platform-owned. |

### Channel kinds

| Discord channel type | Matador kind | Status |
| ---: | --- | --- |
| 0 — text | text | Supported kind conversion |
| 2 — voice | voice | Supported kind conversion |
| 4 — category | category | Supported kind conversion |
| 5 — announcement | announcement | Supported kind conversion |
| 13 — stage | stage | Supported kind conversion |
| 15 — forum | forum | Converted to forum |
| 16 — media | forum | Downgraded; media-specific settings are not preserved |
| Other | — | Unsupported |

Channel-create payloads currently contain the channel name and kind. Parent IDs, position, topics, slow mode and platform-specific settings require additional destination operations.

### Messages and cards

| Discord | Matador | Notes |
| --- | --- | --- |
| Message text | Card text | Basic text conversion |
| Embed title | Card title | Bounded by supported title length |
| Embed description | Card text | Bounded before conversion |
| Embed colour | Card colour | RGB integer to hex |
| Embed fields | Card fields | Up to 25 simple name/value fields |
| Attachments and stickers | — | Not copied by the current translator |
| Embed media and platform metadata | — | Warning returned |
| Matador cards | Discord embeds | Title, text, colour and simple fields only |
| Matador components and attachments | — | Warning returned |

## Permissions

The permission table is intentionally conservative. Permission bits are not portable by their numeric position. New mappings should be added only after platform documentation and test-server behavior confirm an equivalent.

The shared source is permissions.v1.json.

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

Unmapped bits must be reported; never replace a missing permission with a broader one.

## Low-level event adapter

Both language runtimes retain an SDK-neutral BridgeAdapter that validates envelopes, guards echoes and duplicates, resolves resource IDs, invokes host translators and delegates delivery. It is useful for event exchange between separate running clients but does not perform whole-bot migration.

## Not yet portable automatically

- member lifecycle and profile changes;
- member role assignments and channel permission overwrites;
- reactions, threads and message history;
- voice state, calls and stage sessions;
- moderation actions;
- webhooks and scheduled events;
- binary attachment, sticker and media transfer;
- fully equivalent command registration and advanced interaction components.

Every capability needs a real destination driver implementation and end-to-end tests before it can be described as supported.
