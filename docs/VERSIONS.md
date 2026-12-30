# Project versions and toolchains

Last reviewed: 2026-12-30.

This file tracks the versions that Bixie Bridge itself runs and tests against. Source SDKs detected by the migration scanner are not runtime dependencies and are not installed or pinned by Bridge.

## Bridge packages

| Component | Version or range | Notes |
| --- | --- | --- |
| Bixie Bridge (npm) | 0.3.0 | Source version; not published to npm by this change |
| Bixie Bridge (PyPI) | 0.3.0 | Source version; not published to PyPI by this change |
| `ws` | `^8.23.4` | Optional JavaScript Gateway transport |
| `matador-chat` | `>=0.5.0,<0.6.0` | Optional Python destination SDK; keep within the verified 0.5.x API line |

The Matador SDK constraint is intentionally a compatible minor range, not an unconstrained latest-version wildcard. When Matador publishes a new minor line, Bridge needs a compatibility review and CI run before widening this range.

## Supported CI toolchains

| Runtime | Declared minimum | CI matrix |
| --- | --- | --- |
| Node.js | 22 | 22, 24, 26 |
| Python | 3.11 | 3.11, 3.12, 3.13, 3.14 |

The project minimum remains Node.js 22+ and Python 3.11+. The matrix checks the minimum supported versions and newer supported LTS/current lines; it does not mean every third-party Discord SDK is supported by the Bridge runtime.

## GitHub Actions and release tooling

| Tool | Version |
| --- | --- |
| `actions/checkout` | `v7` |
| `actions/setup-node` | `v7` |
| `actions/setup-python` | `v7` |
| `actions/upload-artifact` | `v7` |
| `actions/download-artifact` | `v8` |
| npm CLI in release workflow | `12.2.3` |

Release packages remain readable source distributions. Updating these toolchains does not publish packages; publishing still requires an explicit release tag and configured registry credentials.

## Source SDK catalogue policy

The 18 source SDKs listed in [FRAMEWORKS.md](FRAMEWORKS.md) are recognised for migration preflight. Recognition is not an install recommendation or a promise of runtime compatibility. Bridge does not install or pin each SDK as a dependency. The compatibility matrix describes which facades actually exist and their tested surface.
