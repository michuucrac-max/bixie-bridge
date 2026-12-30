# First publication setup

The release workflow is `.github/workflows/publish.yml`. It publishes only when a version tag is pushed (for example, `v0.1.0`). The tag must match both `package.json` and `pyproject.toml`.

## 1. Configure PyPI Trusted Publishing

Because this is a new PyPI project, create a pending publisher in your PyPI account:

- Project name: `bixie-bridge`
- Owner: `michuucrac-max`
- Repository: `bixie-bridge`
- Workflow filename: `publish.yml`
- GitHub environment: `pypi`

PyPI will create the project on the first successful workflow publish and convert the pending publisher into a normal publisher.

## 2. Bootstrap the npm package

npm's trusted publisher is configured in the package's Settings page, so the package must exist first.

1. Create a granular npm access token with permission to publish the package.
2. Add it to the GitHub repository as an Actions environment secret named `NPM_TOKEN` in the `npm` environment.
3. Configure the npm package's trusted publisher:
   - Provider: GitHub Actions
   - User/organization: `michuucrac-max`
   - Repository: `bixie-bridge`
   - Workflow filename: `publish.yml`
   - Environment: `npm`
   - Allow direct `npm publish`
4. After the first successful npm publication, delete the `NPM_TOKEN` secret. Later releases use short-lived OIDC credentials instead.

Do not paste tokens into chat, source files, workflow YAML, or commit messages.

## 3. Create the first version tag

When the pending PyPI publisher and the npm bootstrap secret/publisher are configured, push tag `v0.1.0` to `main`. The workflow checks that the tag matches both package manifests, then builds and publishes both runtimes.

## Package names

The intended public names are `bixie-bridge` on npm and `bixie-bridge` on PyPI. Registry name availability must be checked in the respective registries before the first publish. If another maintainer already owns a name, the publish must stop; do not attempt to claim or overwrite another project.

## Release security

- Only prebuilt JavaScript and CPython bytecode wheels are published.
- The private source repository remains private.
- npm OIDC is used after the one-time bootstrap publish.
- PyPI uses Trusted Publishing; no long-lived PyPI token is stored in GitHub.
- Keep the `npm` and `pypi` GitHub environments restricted to trusted maintainers.
