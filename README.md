# Bixie Bridge

> **Independent community software. Not affiliated with Discord or Matador.** Bixie Bridge is created and maintained by the Bixie project. It is not made, published, approved, endorsed, operated or supported by Discord, Matador, or their teams.

Bixie Bridge is a standalone, embeddable compatibility product for translating supported data between Discord and Matador.

**Bixie Bridge is not a server, relay, bot, daemon, web API or Git submodule.** It does not run as a separate process and does not need a port. It is installed as a standalone software distribution and loaded inside the host application that uses it.

## Independence

- This repository is the independent development home of Bixie Bridge.
- Bixie Discord and Bixie Matator do not declare this repository as a Git dependency.
- They do not use it as a submodule, fork or vendored source directory.
- The product distribution is intended to be installed separately on the host machine.
- The Discord and Matador clients, credentials, commands, logs and primary storage remain owned by their respective applications.

A host application still needs a small, maintainer-written adapter to call the installed library. That adapter is not the Bridge source code and should not contain a copy of the translation rules. Installing a library cannot make an application use it automatically without some integration point.

## Distribution model

End users should receive a prebuilt, versioned installer/package, not a source checkout and not a Git URL dependency.

The planned release packages will:
- install the JavaScript runtime module and Python package into a dedicated Bridge installation location;
- expose a simple install/update command;
- keep generated distribution files separate from development source;
- use minification and code obfuscation for the shipped implementation;
- include version and integrity metadata so hosts can verify which build is installed.

**Prebuilt installer artifacts are not published yet.** Until a signed release package is available, this repository should be treated as the development source, not as the end-user installer.

## Source code and obfuscation

A public GitHub source repository is readable by anyone. A public source repository cannot simultaneously hide its source code.

The release package can be compiled, minified and obfuscated so ordinary users only install and run it. That makes the implementation harder to inspect, but it is not strong encryption: code that must execute on a user's machine can usually be extracted or reverse-engineered. Do not put secrets, private tokens or security decisions inside the Bridge package.

If source confidentiality is required, the development repository must be private and only prebuilt release artifacts should be public. This is a separate choice from whether users can download and install the product.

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

- It does not run a central translation server.
- It does not connect to Discord or Matador by itself.
- It does not store either platform's primary data.
- It does not own command registration.
- It does not exchange platform tokens.
- It does not guarantee that every feature has an equivalent on the other platform.

The host application performs native API calls with its own existing client and credentials.

## Development requirements

- Node.js 22 or newer.
- Python 3.11 or newer.
- No third-party runtime dependencies for the translation core.

Run source tests from a checkout:

```bash
npm test
PYTHONPATH=python python -m unittest discover -s python/tests -v
```

## Repository layout

```text
protocol/
  v1/
src/
  core/
  translators/
  adapters/
python/
  bixie_bridge/
tests/
python/tests/
docs/
```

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
