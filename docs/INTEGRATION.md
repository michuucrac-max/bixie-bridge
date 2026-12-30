# Installation and host integration

## Product installation

Bixie Bridge is intended to be installed as a standalone, prebuilt distribution. It is not installed by adding this Git repository as a dependency, submodule or vendored source folder in a consumer repository.

**The public installer/release artifacts have not been published yet.** Do not use a Git URL install as a substitute for the intended distribution model.

Once the signed release packages are published, this document will provide the one-line installer for each supported host runtime.

## Host integration

Installing the software places the runtime on the host machine. The host application's maintainer must still add a small adapter that loads the installed runtime and invokes it from existing event handlers. The Bridge does not patch a bot or start a service on its own.

### Node.js host

The final Node.js installer will expose a stable module path or package entry point. The Bixie Discord process will load that installed module from its own process. It will keep its existing Discord.js client and Discord token.

### Python host

The final Python installer will expose the Bridge package in the host Python environment. The Bixie Matator process will import it from its existing process. It will keep its existing Matador SDK client and Matador token.

## Responsibility split

The Bridge converts and validates payloads. The host application must:
- resolve destination server, role, channel and member IDs;
- enforce native platform permissions and role hierarchy;
- perform API calls using its own client;
- record resource links and correlation metadata in its existing storage;
- prevent events caused by translated writes from looping back.

## No central translator

There is no Bridge daemon, REST API, localhost listener, second bot or message relay. No platform token is sent to a Bixie Bridge service.

## Code visibility

The development source repository is independent from the consumer repositories. Release packages may be compiled and obfuscated so an end user can install them without reading the implementation. Obfuscation is not a guarantee against reverse engineering. If the source repository is public, the source itself remains visible there.
