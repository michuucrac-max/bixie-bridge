# First publication setup

The release workflow is `.github/workflows/publish.yml`. It publishes only when a version tag is pushed (for example, `v0.1.0`). The tag must match both `package.json` and `pyproject.toml`.

## 1. Configure PyPI Trusted Publishing

Because this is a new PyPI project, create a pending publisher in your PyPI account under Account Settings → Publishing:

- Project name: `bixie-bridge`
- Owner: `michuucrac-max`
- Repository: `bixie-bridge`
- Workflow filename: `publish.yml`
- GitHub environment: `pypi`

PyPI will create the project on the first successful workflow publish and convert the pending publisher into a normal publisher.

## 2. Prepare the first npm publication

npm trusted-publisher settings are available from the package's settings page, so the package must exist before OIDC can be configured.

1. In GitHub repository Settings → Environments, create an environment named `npm`.
2. Create a short-lived npm granular access token with permission to publish the new package, then add it to the `npm` environment as the Actions secret `NPM_TOKEN`. Never paste the token into chat or commit it.
3. After the first successful npm publication, open the new package's Settings → Trusted Publisher and add:
   - Provider: GitHub Actions
   - User/organization: `michuucrac-max`
   - Repository: `bixie-bridge`
   - Workflow filename: `publish.yml`
   - Environment: `npm`
   - Allow direct `npm publish`
4. Delete the `NPM_TOKEN` secret. Future releases will use short-lived npm OIDC credentials instead.

## 3. Prepare GitHub environments

Create an environment named `pypi` in repository Settings → Environments. Restrict both `npm` and `pypi` environments to trusted maintainers. The workflow refers to these exact environment names.

## 4. Verify names and create the first release

Before publishing, confirm that `bixie-bridge` is available on both registries:

- npm: https://www.npmjs.com/package/bixie-bridge
- PyPI: https://pypi.org/project/bixie-bridge/

The intended public names are `bixie-bridge` on npm and `bixie-bridge` on PyPI. If another maintainer already owns a name, stop and choose a different name; do not attempt to overwrite or claim another project.

Once the PyPI pending publisher and npm bootstrap secret are ready, push tag `v0.1.0` to `main`. The workflow checks that the tag matches both package manifests, builds both runtimes, tests the Python wheels, and publishes them.

## Release security

- Only prebuilt JavaScript and CPython bytecode wheels are published.
- The private source repository remains private.
- npm OIDC is used after the one-time bootstrap publication.
- PyPI uses Trusted Publishing; no long-lived PyPI token is stored in GitHub.
- Do not put platform tokens, signing secrets or authentication credentials inside the package.
