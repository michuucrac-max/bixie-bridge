# Compatibility matrix

This document separates data translators from the bot portability runtime. A field converter does not automatically mean a complete event handler, command system or platform driver exists.

## Source SDK recognition

The preflight scanner recognises the following Discord SDK families. Recognition means Bridge can identify a project for assessment; it does not mean a runtime facade or destination driver exists.

| Language family | Recognised SDKs | Runtime status |
| --- | --- | --- |
| JavaScript / TypeScript | discord.js, Eris, Discordeno | discord.js partial facade; Eris and Discordeno have low-level message/event normalizers for custom connectors, not complete SDK runtimes |
| Python | discord.py, Pycord, Nextcord, Disnake, Hikari, Interactions.py | discord.py / Pycord have an initial partial facade; Nextcord and Disnake have import-compatibility packages that re-export the same subset. Hikari and Interactions.py remain scan-only. The original SDK distributions must be removed to avoid namespace conflicts. |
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
| Matador REST/Gateway driver | Early alpha | Gateway server auto-discovery, per-server command registration, automatic join handling, reconnect/backoff and structured logs; mocked transport tests only, live end-to-end validation still required |
| Callback driver contract | Available | For custom integrations and future platform drivers |
| Eris / Discordeno event and message adapters | Initial data adapters | Convert selected message models and create validated Bridge event envelopes; a host still supplies Gateway, authentication, resource lookup, rate limits and delivery |
| Nextcord / Disnake import aliases | Partial facade aliases | Re-export the current discord.py-shaped subset; SDK-specific APIs are not implemented |
| Python discord.py / Pycord-shaped facade | Early subset | Matador destination; Client, Bot prefix commands, READY / message events, text send/reply/edit/delete, basic embeds; not a full replacement |
| Native Discord destination driver | Not implemented | Required for Matador-Python-to-Discord migration |
| Automatic source rewriting | Limited first codemod | Opt-in Discord.js import/manifest preparation for Node.js -> Matator; backups are created. General API rewrites are not implemented |

## Preflight feature coverage

The scanner also reports these additional Discord feature families: member lifecycle and member management, moderation and bans, reactions, threads/forum posts, invites, custom emojis and stickers, polls, audit logs and AutoMod. These are compatibility findings only. A detected occurrence does not mean Bridge implements that runtime feature on Matador; review the note and test the equivalent operation separately.

## Runtime API coverage

| API area | Current facade | Status |
| --- | --- | --- |
| Client construction and login lifecycle | Explicit driver or BIXIE_BRIDGE_TARGET=matador | Partial |
| Multi-server operation | One connection discovers every server in Gateway READY and tracks SERVER_CREATE/UPDATE/DELETE | Partial; caches are local to the current connection/shard |
| Python sharding | Native Matador shard tuple passed through; each shard discovers its own servers and registers local command handlers; only shard 0 writes command definitions | Partial |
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
| Command registration | SlashCommandBuilder subset; no-ID sync targets every Gateway-discovered server and new servers are added automatically | Partial; non-destructive per-server creates; global scope remains opt-in |
| File and attachment transfer | Not implemented | Unsupported |
| Voice, threads, webhooks and advanced components | Not implemented | Unsupported |
| Full permissions and channel overwrites | Translator exists; runtime coverage incomplete | Review required |

The JavaScript facade and Matador driver are not a drop-in replacement for every discord.js class or method. The Python facade and the Nextcord/Disnake aliases expose only the tested discord.py-shaped subset; see the Python API coverage section below.

## Python discord.py / Pycord facade

| API area | Current facade | Status |
| --- | --- | --- |
| `discord.Client` / `discord.ext.commands.Bot` | Basic lifecycle and native Matador bot connection | Partial |
| `@bot.event` / `@bot.listen` / `add_listener` | READY, message, message edit/delete, guild, channel and member events | Partial |
| Prefix commands | `@bot.command`, aliases, `when_mentioned_or`, `Context.send/reply`, basic string/int/float/bool arguments | Partial |
| Message objects | Author, channel, guild, reply, edit and delete | Partial |
| Embeds | Title, description, colour and simple fields to Matador cards | Partial |
| Intents | Familiar object and names only; Matador's portal permissions are configured separately | Limited |
| Flat slash commands / app_commands | `tree.command`, `tree.add_command`, typed options and `tree.sync()` for all discovered servers; optional `guild` / `guilds` scoping | Partial; optional allow-list |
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

Normal operation requires no server IDs. After Gateway READY, the JavaScript driver and Python facade enumerate every server in the connection's cache and individually create missing slash commands in each server. A server joined later is detected through SERVER_CREATE and receives the same command definitions. Python calls made in setup_hook are queued until READY. Optional `test_servers=[...]` / `MATADOR_TEST_SERVER_IDS` values still restrict a development sync; the JavaScript facade also accepts per-call `guildIds`. Bridge reads the current command list and validates each scope before creating missing commands. It never calls the whole-list replacement endpoint, deletes commands or overwrites conflicting definitions. Global creation is not used as a fallback.

## Snippet editor and translation preview

The web snippet editor recognizes JavaScript, JSX, TypeScript, TSX, Python, Java, Kotlin, C#, Go, Rust, PHP, Lua, HTML, CSS and JSON. Detection uses source signatures and the file extension; a strong content match can correct a mismatched extension. The editor provides line numbers, local syntax highlighting, expand mode, and side-by-side source/output previews.

This is not a universal code translator. The only source rewrite currently applied by the preview is the supported discord.js import rewrite for the Matador destination. Python discord.py-family projects can receive a compatibility-facade plan without source rewriting. Other combinations remain diagnostic-only and preserve the original code.

## Driver safeguards

- The Matador driver uses a separate Matador bot token.
- Command sync targets every Gateway-discovered server by default and uses individual create calls. An explicit test-server allow-list is optional for development. Global command creation needs explicit opt-in; replacement/deletion is not used.
- Unsupported permission bits cause role conversion to fail instead of being silently dropped.
- Unsupported attachment and component payloads fail visibly.
- The JavaScript Gateway driver sends periodic heartbeats, retries transient startup failures and reconnects after an established connection drops with capped exponential backoff. Its logs and lifecycle events expose disconnect/reconnect attempts.
- The Python Matador SDK's Gateway listener reconnects with backoff; Bridge logs startup, server lifecycle, command sync and callback failures. Exceptions in one user event listener are logged and do not block other listeners.
- These transport tests use mocks; live account testing remains outstanding.

## Reliability and diagnostics

| Area | Behavior | Notes |
| --- | --- | --- |
| JavaScript Gateway startup | Retries transient GET/Gateway failures with exponential backoff | 401/403 authentication failures are surfaced immediately |
| JavaScript reconnect | Reconnects after unexpected close; refreshes READY cache and rechecks known-server commands | Configurable retry count and backoff |
| Python Gateway | Uses the Matador SDK's built-in reconnect loop | Bridge re-runs discovered-server command sync on READY |
| Event callbacks | Exceptions are logged; remaining callbacks continue | Cancellation still propagates |
| Python logging | Dedicated `bixie_bridge` logger; `configure_logging(level, stream)` helper | `BIXIE_BRIDGE_LOG_LEVEL` supported |
| JavaScript logging | Structured `onLog(entry)` callback and console logger | Also emits a `log` client event |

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
| Attachments | Streaming transfer engine | Requires native source-download and destination-upload connector callbacks; the built-in Matador driver does not yet provide a verified uploader. |
| Stickers | — | Not copied |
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
