# Source SDK adapters

Bixie Bridge separates source SDKs from destination-platform drivers. The functions in this document are small, explicit adapters. They normalize selected data; they do not create authenticated native Gateway clients or promise a complete replacement for the source SDK.

## Eris and Discordeno

The JavaScript adapters can turn message models into the shared Bridge message/card representation and create versioned Bridge event envelopes.

```js
import {
  erisMessageToMatadorCards,
  discordenoMessageToMatadorCards,
  erisMessageEvent,
  discordenoMessageEvent
} from "bixie-bridge";

// Eris message object
const erisCards = erisMessageToMatadorCards(erisMessage);

// Discordeno message object
const discordenoCards = discordenoMessageToMatadorCards(discordenoMessage);

// Create normalized events for a host connector to route:
const erisEvent = erisMessageEvent("message.created", erisMessage, erisMessage.guildID);
const discordenoEvent = discordenoMessageEvent(
  "message.created",
  discordenoMessage,
  discordenoMessage.guildId
);
```

Role and channel helpers are exported from `bixie-bridge/eris` and `bixie-bridge/discordeno`. The source platform in these envelopes is `discord`, because Eris and Discordeno are Discord SDKs, not separate destination platforms.

These helpers normalize IDs, message text, author identity, embeds and attachment descriptors. They do not fetch attachments, authenticate, reconnect a Gateway, resolve destination channel IDs, enforce native permissions or deliver the resulting cards. A host application must supply those parts through its own native connector and delivery code.

## Nextcord and Disnake Python aliases

Bridge includes `nextcord` and `disnake` import packages that re-export the same initial Python compatibility subset used by the `discord` facade.

```python
from nextcord.ext import commands
# or:
from disnake.ext import commands

bot = commands.Bot(command_prefix="!")

@bot.event
async def on_ready():
    print("Ready on the Matador destination")
```

Install the repository with the Matador extra:

```bash
python -m pip install ".[matador]"
```

Remove the original Nextcord or Disnake distribution before installing Bridge. These original packages own the same `nextcord` or `disnake` import namespaces, so they must not be installed beside Bridge's compatibility aliases in the same environment.

The aliases expose only the existing partial Python surface: client lifecycle, basic events, prefix commands, text messages, simple embeds, a limited command tree and basic UI components. SDK-specific APIs, advanced checks, extension differences, voice, webhooks, complete permission handling and many other methods are not implemented. Unsupported calls should fail visibly; do not assume a bot is portable because its imports succeed.

## Language detection and preview

`bixie-bridge/language` exports:
- `detectSourceLanguage(code, fileName)`: source-signature and extension-based detection.
- `normalizeSnippetFilename(fileName, detection)`: safe extension correction after a strong content match.
- `supportedSourceLanguages()`: supported editor formats.

The current editor recognizes JavaScript, JSX, TypeScript, TSX, Python, Java, Kotlin, C#, Go, Rust, PHP, Lua, HTML, CSS and JSON. Recognition means Bridge can inspect the text, not that it has a full migration adapter for that language.

`bixie-bridge/translation` exports `translateSourcePreview({ code, analysis, targetPlatform, language })`. Its current supported paths are:
- discord.js to Matador: rewrite imports from `discord.js`, `discord.js/builders` and `@discordjs/builders` to the matching Bixie Bridge entry points.
- The Python discord.py / Pycord / Nextcord / Disnake family to Matador: provide a compatibility-facade plan without rewriting or claiming every API is supported.
- Other directions: return the original code with a diagnostic.

The ZIP preparation still creates backups and modifies only supported imports and dependency manifests. It does not rewrite arbitrary API calls, execute source code, install packages or connect a live bot.

## Additional preflight feature families

The project scanner identifies message events, embeds, channels, roles, commands/interactions, components, permissions, voice, webhooks, scheduled events, member management, moderation, reactions, threads, invites, custom emojis/stickers, polls, audit logs and AutoMod. These are diagnostics, not promises that the destination implements each feature. Review the report before making changes or connecting live credentials.
