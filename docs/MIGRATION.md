# Migration and API compatibility

Bixie Bridge is being developed as a bot portability toolkit. The goal is to let a bot keep as much of its original application logic as possible while Bridge presents a source-compatible API and delegates real operations to a driver for the destination platform.

This is different from synchronising two running bots. A migrated bot should run against one selected destination platform; it should not need a second bot process merely to translate messages.

## Current implementation status

The first compatibility milestone includes:

- a read-only project scanner and migration preflight report;
- a JavaScript compatibility facade for an initial subset of discord.js;
- a callback-based platform driver contract;
- basic message, channel, guild, collection, interaction-response and builder surfaces;
- tests for the runtime contract and scanner.

It does **not** yet include a production-ready Matador driver, full discord.js coverage, or the inverse Matador-Python-to-Discord runtime. The scanner does not rewrite source files. Do not treat a successful scan as proof that the project can run unchanged.

## Inspect a bot

From the project directory:

~~~bash
npx bixie-bridge inspect .
npx bixie-bridge inspect . --json --report bridge-report.json
~~~

Run a directional preflight:

~~~bash
npx bixie-bridge migrate --from discord --to matador .
npx bixie-bridge migrate --from matador --to discord .
~~~

The current migrate command is deliberately read-only. It identifies SDK usage and classifies features as partial, review-required or unsupported. It does not install packages, edit manifests, rewrite files or run the bot.

## JavaScript compatibility surface

The package exposes an initial Discord.js-shaped facade at bixie-bridge/discord. It includes a limited Client, event, message, channel, guild, collection, builder and interaction surface. It is not a drop-in replacement for all discord.js APIs.

The current surface requires an explicitly supplied platform driver. The driver receives native event subscriptions and handles operation names such as messages.create and interactions.reply. A production Matador driver and a production Discord driver have not been implemented yet.

A future driver must:
1. authenticate using its own platform credentials;
2. subscribe to native events and normalize them to the documented compatibility event shape;
3. implement only operations it can actually perform;
4. validate resource IDs and enforce destination permissions;
5. return normalized results or a clear unsupported-operation error;
6. stop event subscriptions and close native resources on disconnect.

Never put a platform token in Bridge envelopes, migration reports or source control.

## Compatibility rules

- A matching method name does not guarantee matching platform behavior.
- Permission bits must be translated explicitly; never copy a raw bitfield.
- Unsupported event types and operations must fail visibly, not silently succeed.
- Platform-specific features such as voice, webhooks, components and scheduled events require dedicated implementations.
- Database access, business logic and platform command registries remain application concerns. Bridge must not merge or overwrite them.

## Migration roadmap

1. Complete the Discord.js-shaped runtime contract.
2. Implement and test the Matador destination driver against the actual Matador SDK/API.
3. Add the inverse Matador Python facade and a Discord destination driver.
4. Extend the scanner into a structured migration planner with file-level findings.
5. Add safe, opt-in codemods only for transformations that can be proven mechanical.
6. Expand API coverage incrementally, with a compatibility test for every newly supported method.

The migration tool should prefer a transparent partial migration over silently changing behavior.
