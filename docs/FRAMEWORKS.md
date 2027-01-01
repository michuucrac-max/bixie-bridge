# Framework support

Bixie Bridge separates **source SDKs** from **destination platforms**. A source SDK is the library an existing bot was written against. A destination platform is where the migrated bot will run. A driver is needed for each destination, and a compatibility facade is needed for each source SDK or genuinely compatible SDK family.

This distinction matters: detecting a dependency or import is not proof that Bridge can execute the bot.

## Recognised source SDKs

| Language | SDKs | Current state |
| --- | --- | --- |
| JavaScript / TypeScript | discord.js, Eris, Discordeno | discord.js has an initial partial facade. Eris and Discordeno have low-level message/event normalizers for custom host connectors; neither has a complete SDK runtime facade. |
| Python | discord.py, Pycord, Nextcord, Disnake, Hikari, Interactions.py | Initial partial facade for discord.py / Pycord, plus Nextcord and Disnake import-compatibility packages that re-export that same tested subset. Hikari and Interactions.py remain preflight-only. |
| Java / Kotlin | JDA, Discord4J | Detected for preflight only. |
| C# | Discord.Net, DSharpPlus | Detected for preflight only. |
| Go | DiscordGo | Detected for preflight only. |
| Rust | Serenity, Twilight | Detected for preflight only. |
| PHP | DiscordPHP | Detected for preflight only. |
| Lua | Discordia | Detected for preflight only. |

## Planned implementation order

1. **Python shared family:** expand the initial discord.py / Pycord facade beyond Client, prefix commands, messages and simple embeds. They share the top-level `discord` import namespace, so the installed distribution must be determined from project dependency metadata. Nextcord and Disnake now have explicit import aliases for the current partial facade; the next step is to grow and test their API-specific behavior rather than advertise them as full replacements.
2. **Python distinct models:** Hikari and Interactions.py. These have different event, command and interaction APIs and still require dedicated adapters.
3. **JavaScript alternatives:** expand the Eris and Discordeno low-level message/event normalizers into separately tested facades. The existing discord.js facade remains independent.
4. **JVM and .NET:** JDA, Discord4J, Discord.Net and DSharpPlus.
5. **Systems languages:** DiscordGo, Serenity and Twilight.
6. **Additional ecosystems:** DiscordPHP and Discordia.

The first goal for every source adapter is a small, tested common surface: client lifecycle, events, text messages, embeds/cards, channels, roles, command registration and interaction responses. The current Matador destination can serve multiple servers per connection; the Python facade also forwards native sharding. Each shard keeps its own server cache, and Bridge restricts application-command sync to shard 0. Features such as voice, attachments, webhooks, permission overwrites and advanced components still require separate capability work.

## Separation rules

- Do not combine source command registries or overwrite native command definitions during migration.
- A source SDK facade must not own or merge the bot's database, business logic, credentials or logs.
- Each language runtime keeps its own native client and event loop. Shared protocol definitions and mapping tables may be reused, but SDK clients and caches are not shared.
- A destination driver owns authentication, native API calls, rate limits, resource validation and event delivery.
- Every unsupported operation must fail visibly. The scanner must never claim a runtime adapter exists simply because it recognises the SDK.
- Test migrations with fixture projects and a disposable destination server before enabling production credentials.

## Current destination scope

The current repository contains an early-alpha JavaScript Matador driver, an initial Python discord.py / Pycord-shaped facade for Matador with partial Nextcord and Disnake import aliases, low-level Eris and Discordeno message/event adapters, and a callback driver contract. The Python facade is incomplete. It does not yet contain a production-ready native Discord destination driver or JVM, .NET, Go, Rust, PHP or Lua runtimes. See [COMPATIBILITY.md](COMPATIBILITY.md) for the exact runtime matrix.
