# Compatibility matrix

This document separates data translators from the bot portability runtime. A field converter does not automatically mean a complete event handler, command system or platform driver exists.

## Source SDK recognition

The preflight scanner recognises the following Discord SDK families. Recognition means Bridge can identify a project for assessment; it does not mean a runtime facade or destination driver exists.

| Language family | Recognised SDKs | Runtime status |
| --- | --- | --- |
| JavaScript / TypeScript | discord.js, Eris, Discordeno | discord.js partial facade only; Eris and Discordeno are scan-only |
| Python | discord.py, Pycord, Nextcord, Disnake, Hikari, Interactions.py | discord.py / Pycord have an initial partial facade for Client, prefix commands, message events and simple embeds; Nextcord, Disnake, Hikari and Interactions.py are scan-only. Declare the dependency because discord.py and Pycord share the import name `discord` |
| Java / Kotlin | JDA, Discord4J | Scan-only; JVM runtime not implemented |
| C# | Discord.Net, DSharpPlus | Scan-only; .NET runtime not implemented |
| Go | DiscordGo | Scan-only; Go runtime not implemented |
| Rust | Serenity, Twilight | Scan-only; Rust runtime not implemented |
| PHP | DiscordPHP | Scan-only; PHP runtime not implemented |
| Lua | Discordia | Scan-only; Lua runtime not implemented |

The scanner reads common source and dependency files, including package.json, Python dependency manifests, Maven/Gradle files, .csproj, go.mod, Cargo.toml and composer.json. It does not execute source code.

## Migration runtime status

| Area | Current status | Notes |
| --- | --- | --- |
| Project inspection CLI | Available | Read-only scan of JavaScript, TypeScript, Python, Java, Kotlin, C#, Go, Rust, PHP and Lua source files plus common dependency manifests |
| Multi-SDK framework recognition | Available | 18 Discord SDKs identified for migration planning; recognition is not runtime support |
| Migration preflight | Available | Classifies detected features; does not rewrite or execute source |
| JavaScript discord.js-shaped facade | Early subset | Client, events, collections, basic messages/channels/guilds, interactions, embeds, component builders and slash-command builders |
| Matador REST/Gateway driver | Early alpha | Mocked transport tests, Gateway heartbeat, multi-server command scopes and environment-based selection; live end-to-end validation still required |
| Callback driver contract | Available | For custom integrations and future platform drivers |
| Python discord.py / Pycord-shaped facade | Early subset | Matador destination; Client, Bot prefix commands, READY / message events, text send/reply/edit/delete, basic embeds; not a full replacement |
| Native Discord destination driver | Not implemented | Required for Matador-Python-to-Discord migration |
| Automatic source rewriting | Limited first codemod | Opt-in Discord.js import/manifest preparation for Node.js -> Matator; backups are created. General API rewrites are not implemented |

## Runtime API coverage

| API area | Current facade | Status |
| --- | --- | --- |
| Client construction and login lifecycle | Explicit driver or BIXIE_BRIDGE_TARGET=matador | Partial |
| Multi-server operation | One connection can handle multiple Matador servers; resource IDs remain server-scoped | Partial; caches are local to the current connection/shard |
| Python sharding | Native Matador shard tuple passed through; only shard 0 syncs Bridge slash commands | Partial |
| Client ready and basic message event dispatch | Normalized Gateway events | Partial |
| Collection cache helpers | Collection | Partial |
| Text message send/reply/edit/delete | REST operations | Partial |
| Simple embeds/cards | Title, text, colour and fields | Partial |
| Persistent UI components | Buttons and single-select menus; explicit IDs and callback registration | Partial |
| Buttons and string menus | Basic components | Partial; no full interaction-state equivalence |
| Interaction replies | Reply, defer, edit and delete | Partial |
| Public interaction follow-up | Sent as a separate channel message | Partial; not tied to the original interaction |
| Private interaction follow-up | No equivalent | Unsupported |
| Channel cache/create/update/delete | READY cache and basic REST operations | Partial |
| Guild cache/fetch | READY cache across all servers on the connection; create/update/remove events | Partial |
| Role create/update/delete | Explicit permission and colour conversion | Partial |
| Member role add/remove | REST operation mapping | Partial |
| Command registration | SlashCommandBuilder subset; individual command creates in one or more explicit server scopes | Partial; non-destructive sync; global scope is opt-in |
| File and attachment transfer | Not implemented | Unsupported |
| Voice, threads, webhooks and advanced components | Not implemented | Unsupported |
| Full permissions and channel overwrites | Translator exists; runtime coverage incomplete | Review required |

The JavaScript facade and Matador driver are not a drop-in replacement for every discord.js class or method. The Python facade is likewise only an initial discord.py / Pycord subset; see the Python API coverage section below.

## Python discord.py / Pycord facade

| API area | Current facade | Status |
| --- | --- | --- |
| `discord.Client` / `discord.ext.commands.Bot` | Basic lifecycle and native Matador bot connection | Partial |
| `@bot.event` / `@bot.listen` / `add_listener` | READY, message, message edit/delete, guild, channel and member events | Partial |
| Prefix commands | `@bot.command`, aliases, `when_mentioned_or`, `Context.send/reply`, basic string/int/float/bool arguments | Partial |
| Message objects | Author, channel, guild, reply, edit and delete | Partial |
| Embeds | Title, description, colour and simple fields to Matador cards | Partial |
| Intents | Familiar object and names only; Matador's portal permissions are configured separately | Limited |
| Flat slash commands / app_commands | `tree.command`, `tree.add_command`, typed options and `tree.sync(guild=...)` / Bridge extension `tree.sync(guilds=[...])` | Partial; configured server allow-list enforced |
| Interaction responses | Initial reply, defer, edit original response, delete original response, public follow-up | Partial |
| Context menus, command groups and autocomplete | Not implemented | Unsupported |
| Cogs and prefix-command decorators | `commands.Cog`, `@commands.command`, `@Cog.listener`, add/remove/get_cog | Partial |
| Extensions | Async `setup(bot)` / `teardown(bot)`, load/unload/reload | Partial; extension dependency management and task loops are not included |
| Background task loops | Not implemented | Unsupported |
| Persistent `discord.ui.View` | `timeout=None`, explicit IDs, `bot.add_view` | Partial |
| View buttons | Primary/non-primary button payloads and callbacks | Partial |
| Select menus | Single-select choices and callbacks | Partial |
| View timeouts, disabled controls, multi-select and modals | Not implemented | Unsupported |
| Attachments, voice, webhooks, permission overwrites | Not implemented by this facade | Unsupported |

The Python facade imports under the familiar `discord` and `discord.ext.commands` namespaces. Remove the original `discord.py` or `py-cord` distribution before installing Bixie Bridge: those distributions also own the `discord` import package and cannot safely be installed side-by-side.

From a repository checkout, install the optional Matador driver with `python -m pip install ".[matador]"`. Once the PyPI release exists, use `pip install "bixie-bridge[matador]"`. The token passed to `bot.run(...)` must be a Matador bot token. Enable Matador's Message Content option in its developer portal for prefix commands; `discord.Intents` is a source-compatibility object, not a translation of Matador portal settings.

Slash-command registration requires an explicit server allow-list. The Python facade accepts `test_servers=[...]` or the Bridge extension `tree.sync(guilds=[...])`; the JavaScript driver accepts `MATADOR_TEST_SERVER_IDS` or per-call `guildIds`. Bridge reads the current command list, validates all target scopes, then calls Matador's individual create-command endpoint only for missing commands. It never calls the whole-list replacement endpoint, deletes commands or overwrites conflicting definitions. Global creation requires explicit opt-in. Always test in disposable Matador servers first.

## Driver safeguards

- The Matador driver uses a separate Matador bot token.
- Command sync is limited to explicit test-server IDs by default and uses individual create calls. Global command creation needs explicit opt-in; replacement/deletion is not used.
- Unsupported permission bits cause role conversion to fail instead of being silently dropped.
- Unsupported attachment and component payloads fail visibly.
- The Gateway driver sends periodic heartbeat pings but reports a disconnect instead of reconnecting automatically.
- These transport tests use mocks; live account testing remains outstanding.

## Dependency versions

See [VERSIONS.md](VERSIONS.md) for exact dependency and CI toolchain versions.

The project runtime targets Node.js 22 or newer and Python 3.11 or newer. CI checks Node 22/24/26 and Python 3.11/3.12/3.13/3.14. The optional JavaScript Gateway transport uses `ws 8.23.4`; the optional Python Matador driver is constrained to `matador-chat>=0.5.0,<0.6.0`. Source SDKs listed above are detected for migration planning, not installed as Bridge runtime dependencies.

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

### Messages and cards

| Discord | Matador | Notes |
| --- | --- | --- |
| Message text | Message content | Basic text conversion |
| Embed title | Card title | Bounded by supported title length |
| Embed description | Card text | Bounded before conversion |
| Embed colour | Card colour | RGB integer to hex |
| Embed fields | Card fields | Simple name/value fields |
| Attachments and stickers | — | Not copied |
| Embed media and platform metadata | — | Warning returned |

## Permissions

Permission bits are not portable by their numeric position. Only explicitly mapped capabilities may be translated. Unmapped bits must be reported; never replace a missing permission with a broader one.

The shared mapping source is `permissions.v1.json`.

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

## Low-level event adapter

Both language runtimes retain an SDK-neutral BridgeAdapter that validates envelopes, guards echoes and duplicates, resolves resource IDs, invokes host translators and delegates delivery. It remains useful for event exchange between separate running clients but is not the bot migration runtime.
