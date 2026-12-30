# Bixie Bridge

> **UNOFFICIAL COMMUNITY PROJECT — NOT AFFILIATED WITH DISCORD OR MATADOR.** Bixie Bridge is independently created and maintained by the Bixie project. It is not made, published, approved, endorsed, operated or supported by Discord, Matador, or their teams. It is not a built-in platform feature or an official integration.

Bixie Bridge is an embeddable, bidirectional compatibility library for translating supported resources and events between Discord and Matador.

**It is not a translator server.** There is no central daemon, public API, listening port or separate bridge process. Each host repository installs the language package it needs and calls the bridge functions inside its own existing process.

## Where it runs

| Host repository | Runtime | How Bixie Bridge is used |
| --- | --- | --- |
| Bixie Discord | Node.js | Installed as a Git dependency and imported by the existing Discord.js process. |
| Bixie Matator | Python | Installed from this repository and imported by the existing Matator process. |

The Discord adapter stays inside the Discord process, which keeps the Discord client and Discord token. The Matator adapter stays inside the Matator process, which keeps the Matator SDK client and Matador token. Credentials are never passed between platforms.

## Install in the host repositories

### Bixie Discord (Node.js)

Add the dependency to the Discord repository:

```bash
npm install github:michuucrac-max/bixie-bridge
```

Then import only the functions needed by the existing Discord event handlers:

```js
import {
  discordRoleToMatador,
  discordMessageToMatadorCards,
  translateDiscordPermissions
} from "bixie-bridge";
```

Do not create a second Discord client or a separate bridge process.

### Bixie Matator (Python)

Install the Python package into Matator's existing environment:

```bash
python -m pip install "git+https://github.com/michuucrac-max/bixie-bridge.git"
```

Then import the helpers into the existing Matator modules:

```python
from bixie_bridge import (
    translate_discord_permissions,
    translate_matador_permissions,
)
```

Do not start another Python bot or a local HTTP listener for the bridge.

## Design goals

- One language-neutral JSON event protocol shared by Node.js and Python.
- Explicit, reversible mappings where both platforms have equivalent concepts.
- Clear unsupported-field reports instead of silently discarding information.
- Source/destination ID mapping so updates modify the correct resource instead of creating duplicates.
- Event IDs, correlation IDs and de-duplication to prevent loops and repeated writes.
- Independent Discord and Matator command registries, logs and storage.
- Platform clients, tokens and API calls remain inside their owning repositories.

## Current implementation status

| Capability | Status |
| --- | --- |
| Versioned event envelope | Implemented in JavaScript and Python |
| Discord ↔ Matador permission bitfields | Implemented from one packaged JSON mapping |
| Role normalization and payload conversion | Implemented in JavaScript |
| Channel-kind and parent/category conversion | Implemented in JavaScript |
| Message and card conversion | Implemented in JavaScript for supported text/card fields |
| Source/destination identity map | Implemented in JavaScript as a local JSON helper |
| Event de-duplication | Implemented in JavaScript in memory |
| Python permission and protocol helpers | Implemented and installable as a package |
| Live Discord Gateway wiring | Must be added to the host's existing Discord event handlers |
| Live Matador SDK wiring | Must be added to the host's existing Matator event handlers |
| Production bidirectional sync and conflict resolution | Not enabled yet |

The bridge library itself does not connect to either platform. It provides deterministic translation functions and protocol helpers; each host repository decides when to call them and performs its own platform API operations.

## Repository layout

```text
protocol/
  v1/
    event.schema.json
src/
  core/
  translators/
  adapters/
python/
  bixie_bridge/
    data/
      permissions.v1.json
tests/
python/tests/
docs/
```

## Runtime requirements

- Node.js 22 or newer.
- Python 3.11 or newer.
- No third-party runtime dependencies for the translation core.

## Development and tests

JavaScript:

```bash
npm test
```

Python from the repository checkout:

```bash
python -m pip install --no-deps --no-build-isolation .
python -m unittest discover -s python/tests -v
```

GitHub Actions runs JavaScript syntax checks, JavaScript unit tests and Python tests against the installable package.

## Integration boundaries

### Discord

The existing Bixie Discord process owns the Discord.js client, event subscriptions, Discord API calls and Discord token. The bridge must not create a second client, replace the command registry or write to Discord storage directly.

### Matator

The existing Bixie Matator process owns the Matador SDK client, event subscriptions, Matador API calls and Matador token. The bridge must not create a second bot, replace the Matator command registry or write to Discord storage.

### Storage and commands

- Discord commands remain owned by the Discord bot.
- Matator slash commands remain owned by Bixie Matator.
- Discord storage remains owned by Discord's persistence adapter.
- Matator storage remains owned by Matator's persistence adapter.
- The bridge may provide a small resource identity-map helper, but it must not become a replacement database.

## Safety and correctness rules

1. Never copy raw permission bit positions between platforms.
2. Never assume a Discord field has a Matador equivalent (or vice versa).
3. Never delete a target resource because a source resource is missing from a partial snapshot.
4. Do not apply destructive operations until the host adapter verifies ownership and the operator confirms the action.
5. Keep a stable source-to-target mapping and reject ambiguous matches.
6. Mark translated writes with their origin/correlation metadata so they are not echoed back.
7. Treat member-specific permission overwrites as unsupported until member identity mapping is implemented.
8. Keep test-server registration and deployment safeguards enabled during development.

## Unofficial status

This is an independent community project. Discord and Matador do not sponsor, endorse, maintain or support Bixie Bridge. References to their names identify platform compatibility only.
