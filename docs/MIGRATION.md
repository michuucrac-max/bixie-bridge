# Migration and API compatibility

Bixie Bridge is being developed as a bot portability toolkit. The goal is to let a bot keep as much of its original application logic as possible while Bridge presents a source-compatible API and delegates supported operations to a driver for the destination platform.

This is different from synchronising two running bots. A migrated bot should run against one selected destination platform; it should not need a second bot process merely to translate messages.

## Current implementation status

The current compatibility milestone includes:

- a read-only project scanner and migration preflight report;
- a JavaScript compatibility facade for an initial subset of discord.js;
- an initial JavaScript Matador REST/Gateway driver;
- basic message, card/embed, button/menu, channel, role, interaction and command translations;
- a callback driver contract for custom integrations.

The Matador driver has mocked-transport tests, not live end-to-end validation against a real bot account. It does not yet cover the whole discord.js API, file transfers, voice, webhooks, complete component semantics or all permission operations. The inverse Matador-Python-to-Discord facade and a native Discord destination driver are still roadmap work. The scanner does not rewrite source files.

## Inspect a bot

~~~bash
npx bixie-bridge inspect .
npx bixie-bridge inspect . --json --report bridge-report.json
~~~

Run a directional preflight:

~~~bash
npx bixie-bridge migrate --from discord --to matador .
npx bixie-bridge migrate --from matador --to discord .
~~~

The current migrate command is read-only. It identifies SDK usage and classifies features as partial, review-required or unsupported. It does not install packages, edit manifests, rewrite files or run the bot.

## JavaScript compatibility surface

The package exposes an initial Discord.js-shaped facade at `bixie-bridge/discord`. It includes a limited Client, event, message, channel, guild, collection, builder and interaction surface. It is not a drop-in replacement for all discord.js APIs.

### Using the Matador driver

~~~js
import { Client, GatewayIntentBits } from "bixie-bridge/discord";
import { MatadorDriver } from "bixie-bridge/matador";

const driver = new MatadorDriver({
  testServerId: process.env.MATADOR_TEST_SERVER_ID
});
const client = new Client({
  driver,
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
});

client.on("messageCreate", async message => {
  if (message.content === "!ping") await message.reply("Pong");
});

await client.login(process.env.MATADOR_TOKEN);
~~~

Install the optional `ws` dependency with the package to use the Gateway transport. The driver reads a bot token at runtime and sends it only in the Matador REST Authorization header and Gateway connection header.

Matador command registration replaces the app's full command list. Bridge therefore blocks global command replacement unless `allowGlobalCommands: true` is explicitly configured. Set `testServerId` during development.

The driver currently supports the operations listed in [COMPATIBILITY.md](COMPATIBILITY.md). Unsupported operations fail visibly. It does not reconnect the Gateway automatically yet; a closed connection is reported to the host.

## Compatibility and driver rules

- A matching method name does not guarantee matching platform behavior.
- Permission bits must be translated explicitly; never copy a raw bitfield.
- Unsupported event types and operations must fail visibly, not silently succeed.
- Platform-specific features such as voice, files, webhooks, advanced components and scheduled events require dedicated implementations.
- Database access, business logic and platform command registries remain application concerns. Bridge must not merge or overwrite them.

## Migration roadmap

1. Expand the Discord.js-compatible runtime and its tested API surface.
2. Verify the Matador driver in a disposable test server and add the missing operations incrementally.
3. Implement the inverse Matador Python facade and a Discord destination driver.
4. Extend the scanner into a structured migration planner with file-level findings.
5. Add safe, opt-in codemods only for transformations that can be proven mechanical.
6. Test each migration against fixture bots and live disposable servers before calling a capability supported.

The migration tool should prefer a transparent partial migration over silently changing behavior.
