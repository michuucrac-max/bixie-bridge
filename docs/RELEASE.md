# Releasing Bixie Bridge

See [VERSIONS.md](VERSIONS.md) for the currently tested runtime matrix, optional dependencies and GitHub Actions versions.

Bixie Bridge publishes normal, readable source packages under the MIT license. There is no obfuscation or bytecode-only distribution.

## Package targets

- npm: `bixie-bridge` for Node.js 22+ (CI: 22, 24 and 26)
- PyPI: `bixie-bridge` for Python 3.11+ (CI: 3.11 through 3.14)

The JavaScript package contains the JavaScript library, protocol, docs and host examples. The Python distribution contains the Python sources and the shared permission-map data.

## First-time account setup

Before creating a release tag:

1. Confirm that the GitHub repository is public and that all committed source files are intended for public distribution.
2. Confirm that `bixie-bridge` is available on npm and PyPI. If either name is taken, stop and choose a distinct package name in both manifests before publishing.
3. Create GitHub Actions environments named `npm` and `pypi`, restricted to trusted maintainers.
4. Configure PyPI Trusted Publishing with owner `michuucrac-max`, repository `bixie-bridge`, workflow `release.yml`, and environment `pypi`. For a new PyPI project, create a pending publisher first.
5. For the initial npm publication, create a narrowly scoped granular npm token and store it as the `NPM_TOKEN` secret in the `npm` GitHub environment. After the first successful publication, configure npm Trusted Publishing for `michuucrac-max/bixie-bridge`, workflow `release.yml`, environment `npm`, allow direct `npm publish`, then delete `NPM_TOKEN`. npm Trusted Publishing requires npm CLI 11.5.1+ and Node 22.14.0+; the current release workflow uses Node 26 and npm 12.2.3.

Never paste registry tokens into chat, source files, workflow YAML or commits. The workflow uses short-lived OIDC authentication for npm after the bootstrap release and for PyPI.

## Release procedure

The manifests currently use version `0.4.0`. The `release.yml` workflow runs only for tags matching `v*`, checks that the tag matches both manifests, runs tests, and publishes the JavaScript package and Python wheel/source archive.

After the first-time setup is complete, create and push a tag matching the manifests, for example:

```bash
git tag v0.4.0
git push origin v0.4.0
```

Do not create the tag until registry names, publisher settings and the npm bootstrap credential are ready. Package versions are immutable; publish a new version for every change.

Release packages include the public contributor attribution in [CREDITS.md](../CREDITS.md), Python package data and package metadata.

## Release contents

- npm package: readable JavaScript source, package metadata, protocol data, docs and examples.
- PyPI package: readable Python source and protocol data.
- No private source files, platform tokens, personal secrets or obfuscated artifacts.
- No Bixie or Matator repository is used as a Git dependency by Bridge.
