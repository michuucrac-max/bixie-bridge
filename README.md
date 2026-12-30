# Bixie Bridge

> **UNOFFICIAL COMMUNITY PROJECT — NOT AFFILIATED WITH DISCORD OR MATADOR.** Bixie Bridge is independently created and maintained by the Bixie project. It is not made, published, approved, endorsed, operated or supported by Discord, Matador, or their teams. It is not a built-in platform feature or an official integration.

Bixie Bridge is a bidirectional compatibility layer for translating supported resources and events between Discord and Matador.

The project is deliberately separate from both platform bots. It owns its protocol, translation rules, adapters and tests. It must not own either bot's command registry or primary storage.

## Design goals

- One language-neutral JSON protocol shared by Node.js and Python.
- Explicit, reversible mappings where both platforms have equivalent concepts.
- Clear unsupported-field reports instead of silently discarding information.
- Source/destination ID mapping so updates modify the correct resource instead of creating duplicates.
- Event IDs, correlation IDs and deduplication to prevent loops and repeated writes.
- Independent Discord and Matator command registries, logs and storage.
- Local, authenticated transport when both processes run inside the same host.

## Current implementation status

The first release establishes the shared protocol and deterministic translation primitives.

| Capability | Status |
| --- | --- |
| Versioned event envelope | Implemented |
| Discord ↔ Matator permission bitfields | Implemented with explicit supported-bit table |
| Role normalization and payload conversion | Implemented |
| Channel-kind and parent/category conversion | Implemented |
| Canonical message and Matator card conversion | Implemented for supported text/card fields |
| Source/destination identity map | Implemented as a local JSON store |
| Event de-duplication | Implemented in memory |
| Python protocol and permission helpers | Implemented |
| Live Discord Gateway adapter | Integration contract only |
| Live Matator SDK adapter | Integration contract only |
| Production bidirectional sync and conflict resolution | Not enabled yet |

The current code does not connect to either platform on its own. Platform adapters must be wired into the existing Bixie Discord and Bixie Matator processes after their API behaviours are tested in a dedicated test server.

## Repository layout

```text
protocol/
  v1/
    event.schema.json
    permissions.json
src/
  core/
  translators/
  adapters/
python/
  bixie_bridge/
tests/
docs/
```

## Runtime requirements

- Node.js 22 or newer for the JavaScript package.
- Python 3.11 or newer for the Python helper package.
- No third-party runtime dependencies are required by the translation core.

## JavaScript setup

```bash
npm test
```

Import the package from Node.js:

```js
import {
  createEnvelope,
  translateDiscordPermissions,
  translateMatatorPermissions,
  discordRoleToMatator,
  matatorRoleToDiscord,
} from "bixie-bridge";
```

## Python setup

The Python helpers live in `python/bixie_bridge`. From a checkout of this repository:

```bash
PYTHONPATH=python python -m unittest discover -s python/tests -v
```

The helpers read the canonical permission table from `protocol/v1/permissions.json`; do not create a second hand-maintained permission map in a consuming bot.

## Integration boundaries

### Discord

The Discord adapter belongs in the Node.js Discord process because that process owns the Discord.js client and Discord token. The token must never be passed to Matator or the bridge protocol.

### Matator

The Matator adapter belongs in the independent Python Matator process because that process owns its Matator SDK client and Matador token. The Matador token must never be passed to Discord.

### Transport

For a co-hosted deployment, use a loopback-only HTTP transport with a per-process random bearer token, bounded request bodies, timeouts and no token logging. Do not expose the internal bridge route publicly. Remote deployments must use a separately secured transport; do not bind an unauthenticated service to a public interface.

### Storage and commands

- Discord commands remain owned by the Discord bot.
- Matator slash commands remain owned by Bixie Matator.
- Discord storage remains owned by Discord's persistence adapter.
- Matator storage remains owned by Matator's persistence adapter.
- The bridge may store only source/destination ID links and delivery checkpoints required for translation. It must not become a replacement database.

## Safety and correctness rules

1. Never copy raw permission bit positions between platforms.
2. Never assume a Discord field has a Matator equivalent (or vice versa).
3. Never delete a target resource because a source resource is missing from a partial snapshot.
4. Do not apply destructive operations until the adapter verifies ownership and the operator confirms the action.
5. Keep a stable source-to-target mapping and reject ambiguous matches.
6. Mark translated writes with their origin/correlation metadata so they are not echoed back.
7. Treat member-specific permission overwrites as unsupported until member identity mapping is implemented.
8. Keep test-server registration and deployment safeguards enabled during development.

## Unofficial status

This is an independent community project. Discord and Matador do not sponsor, endorse, maintain or support Bixie Bridge. References to their names identify platform compatibility only.
