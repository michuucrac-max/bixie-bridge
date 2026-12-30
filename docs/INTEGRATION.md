# Host integration examples

These examples show where the library belongs. They deliberately leave the platform API call to the owning host repository.

## Bixie Discord (Node.js)

Install the library in the Discord repository:

```bash
npm install github:michuucrac-max/bixie-bridge
```

Call it from an existing Discord.js event handler:

```js
import {
  discordRoleToMatador,
  discordMessageToMatadorCards
} from "bixie-bridge";

// Inside an existing GuildRoleUpdate handler:
const translatedRole = discordRoleToMatador(role);

if (translatedRole.metadata.unsupported_permissions.length) {
  console.warn("[BRIDGE] Unsupported Discord role permissions:", translatedRole.metadata.unsupported_permissions);
}

// Pass translatedRole.payload to the Matator-side integration through
// the host application's existing integration mechanism.

// Inside an existing MessageCreate handler:
const translatedMessage = discordMessageToMatadorCards(message);
if (translatedMessage.metadata.warnings.length) {
  console.info("[BRIDGE] Message conversion warnings:", translatedMessage.metadata.warnings);
}
```

Bixie Discord keeps its current Discord.js client and Discord token. The bridge does not create a second client or process.

## Bixie Matator (Python)

Install the Python package in the existing Matator environment:

```bash
python -m pip install "git+https://github.com/michuucrac-max/bixie-bridge.git"
```

Call the helpers from the existing Matator modules:

```python
from bixie_bridge import matador_role_to_discord, matador_channel_to_discord

translated_role = matador_role_to_discord(role)
if translated_role["metadata"]["unsupported_permissions"]:
    logger.warning(
        "Unsupported Matador role permissions: %s",
        translated_role["metadata"]["unsupported_permissions"],
    )

translated_channel = matador_channel_to_discord(channel)
```

Bixie Matator keeps its current Matador SDK client and Matador token. The bridge does not start another bot or listener.

## Important boundary

The examples convert payloads only. The host repository must:
- resolve destination server, role, channel and member IDs;
- enforce the relevant platform permissions and role hierarchy;
- call the destination platform API using its own client;
- record the link and correlation metadata in its own persistence layer;
- ignore events caused by the bridge's own writes to prevent echo loops.

Do not pass Discord or Matador tokens into Bixie Bridge, event envelopes or the other host process.
