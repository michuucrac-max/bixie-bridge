# Bixie Bridge

**Bixie Bridge is open-source, independent community software. It is not affiliated with, sponsored by, endorsed by, or supported by Discord or Matador.** Their names are used only to identify the platforms supported by this compatibility library.

Bixie Bridge is an SDK-neutral compatibility library for translating supported data between Discord and Matador. It provides a shared event protocol, bidirectional converters, identity mapping helpers and host adapters for JavaScript and Python.

- **License:** MIT. The source repository is currently still private; its visibility must be changed to public in GitHub Settings before outside contributors can access it.
- **JavaScript:** Node.js 22 or newer.
- **Python:** Python 3.11 or newer.
- **Runtime dependencies:** none for the translation library itself.
- **Current version:** 0.1.0.

## Installation

After the package is published to the registries:

**Node.js**
```bash
npm install bixie-bridge
```

**Python**
```bash
python -m pip install bixie-bridge
```

The first public registry release has not been published yet. To work from a local checkout during development:

**Node.js**
```bash
npm install ./path/to/bixie-bridge
```

**Python**
```bash
python -m pip install ./path/to/bixie-bridge
```

Do not add the Bridge source files directly to Bixie or Matator. Install the package and connect it through the host adapter.

## What is included?

| Component | Purpose |
| --- | --- |
| Versioned JSON protocol | Common event envelope shared by both languages |
| Permission translator | Explicit Discord ↔ Matador permission-bit mapping |
| Role translator | Role fields, colours and safe metadata |
| Channel translator | Supported channel-kind conversion |
| Message translator | Plain text, simple embeds and cards |
| Identity map | Reciprocal IDs for roles, channels and messages |
| Event deduplicator | In-memory duplicate guard with configurable TTL |
| BridgeAdapter | Validates, maps, translates and delivers through host callbacks |
| Host examples | Discord.js adapter and Python Matator adapter |

See [compatibility](docs/COMPATIBILITY.md) for supported fields and warnings.

## The adapter: how a bot uses Bridge

Bridge does not create Discord or Matador clients. Each bot keeps its own SDK client, token, command registry and primary storage. The host adapter connects existing event handlers to Bridge.

The adapter pipeline is:

1. Receive a native platform event from the existing bot client.
2. Normalize it and create a Bridge v1 envelope.
3. Ignore bridge-originated echoes and already processed event IDs.
4. Resolve the destination server/channel/resource ID from the host's own storage.
5. Convert only fields with a documented equivalent.
6. Report unsupported fields as warnings.
7. Call the host-provided delivery callback, which uses the host's native SDK or configured transport.
8. Save the processed event ID and destination receipt in the host's existing storage.

The adapter never receives platform tokens and never writes directly to a platform API.

### JavaScript / Bixie

Install the package, then attach the adapter to Bixie's existing Discord.js client:

- [Complete Discord.js → Matador example](examples/bixie-discord-to-matador.js)
- API: `BridgeAdapter`, `discordMessageEvent`, `discordMessageToMatadorCards`

### Python / Matator

Install the package in Matator's Python environment and register the returned message handler through Matator's existing event system:

- [Complete Matator → Discord example](examples/matator-to-discord.py)
- API: `BridgeAdapter`, `create_envelope`, `matador_message_to_discord_payload`

These examples deliberately accept host callbacks for ID lookup, native delivery and durable event storage. The repository does not guess SDK method names or replace your existing clients.

## Important: a library is not a transport

If Bixie and Matator run as separate processes, the two processes still need a way to exchange Bridge envelopes. That can be an existing authenticated API, local IPC, a queue, or a single host process that owns both platform clients. Bridge defines the event format and translation, but it does not start a daemon, web server, relay or message queue.

Choose one transport and keep it authenticated. Do not expose bot tokens to Bridge or place them inside event payloads.

## Independence and separation

- Bixie Discord and Bixie Matator are separate host applications.
- Each host owns its own platform client and credentials.
- Discord commands and Matator commands stay separate.
- Each host keeps its own primary database, logs and delivery checkpoints.
- Bridge is a shared library; it is not a third bot and does not own either bot's state.
- Host repositories install Bridge as a package; they do not need a Git submodule or copied translator source.

## Safety and correctness rules

1. Never copy raw permission bit positions between platforms.
2. Never assume a field has an equivalent on the other platform.
3. Unmapped permission bits and unsupported fields must be logged or surfaced.
4. Never silently grant broader permissions to replace an unsupported permission.
5. Never delete a destination resource because a source snapshot is incomplete.
6. Do not process a translated write as a fresh source event; use an origin marker and event de-duplication.
7. Persist processed event IDs in the host's storage if duplicate prevention must survive restarts.
8. Keep platform tokens and other secrets in the host's secret manager, never in Bridge envelopes.

## Development

Run from the repository root:

```bash
npm test
python -m unittest discover -s python/tests -v
```

See:
- [Architecture](docs/ARCHITECTURE.md)
- [Installation and integration](docs/INTEGRATION.md)
- [Compatibility matrix](docs/COMPATIBILITY.md)
- [Event schema](protocol/v1/event.schema.json)

## License

MIT. See [LICENSE](LICENSE).
