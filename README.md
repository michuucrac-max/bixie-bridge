# Bixie Bridge

> **Independent community software. Not affiliated with Discord or Matador.** Bixie Bridge is created and maintained by the Bixie project. It is not made, published, approved, endorsed, operated or supported by Discord, Matador, or their teams.

Bixie Bridge is a standalone, embeddable compatibility library for translating supported data between Discord and Matador.

## Install the prebuilt package

Choose the package for the host application's runtime:

**Node.js (Bixie and other JavaScript hosts)**

```bash
npm install bixie-bridge
```

**Python (Matator and other Python hosts; CPython 3.11–3.14 builds)**

```bash
python -m pip install bixie-bridge
```

The public package registries contain only the prebuilt distribution. The development repository is private. Do not install Bridge from a Git URL or clone its source to use the released package.

## Important: installation does not connect applications automatically

Bixie Bridge is a library, not a running service. It is not a server, relay, bot, daemon, web API or Git submodule. It does not run as a separate process and does not need a port.

A host application needs a small maintainer-written adapter to load the installed package and call its functions. That adapter belongs to the host application and must use that application's existing client and credentials. Installing a library cannot make an application use it automatically without an integration point.

Bixie Discord and Bixie Matator retain their separate platform clients, credentials, commands, logs and primary storage. Bridge does not make one platform's commands or storage overwrite the other's.

## What it translates

| Area | Current library support |
| --- | --- |
| Event envelope | Versioned, language-neutral JSON protocol |
| Permissions | Explicit Discord ↔ Matador bit mappings |
| Roles | Role payload and colour conversion |
| Channels | Supported channel-kind conversion |
| Messages | Text, simple embeds and cards |
| Identity mapping | Local source/destination resource ID map |
| Duplicate handling | Event de-duplication helper |

Unsupported fields are returned as warnings. The translator must never silently invent an equivalent or grant broader permissions.

## What it does not do

- It does not connect to Discord or Matador by itself.
- It does not store either platform's primary data.
- It does not own command registration.
- It does not exchange platform tokens.
- It does not guarantee that every feature has an equivalent on the other platform.

## Distribution and code protection

The JavaScript package is bundled, minified and obfuscated. The Python package contains CPython bytecode rather than the original `.py` source files. This makes casual inspection harder, but it is not cryptographic secrecy: code that executes on a user's machine can potentially be extracted or reverse-engineered. Never put secrets, platform tokens or security decisions inside the Bridge package.

Package versions are immutable. Installations should pin a tested version where reproducible deployments are required.

## Development requirements

The private development repository uses Node.js 22 or newer and Python 3.11 or newer. Runtime translation helpers have no third-party runtime dependencies.

## Important safety boundaries

1. Never copy raw permission bit positions between platforms.
2. Never assume a field has an equivalent on the other platform.
3. Never delete a target resource because a source snapshot is incomplete.
4. Reject ambiguous resource identity matches instead of guessing.
5. Tag translated writes to prevent event echo loops.
6. Treat member-specific permission overwrites as unsupported until member identity mapping is implemented.
7. Keep platform tokens and primary storage inside their owning applications.

## Unofficial status

Bixie Bridge is an independent community project. Discord and Matador do not sponsor, endorse, maintain or support it. References to their names identify platform compatibility only.
