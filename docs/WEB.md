# Bixie Bridge web workspace

The web workspace is an upload-and-review layer on top of the existing Bixie Bridge analyser and migration preparation code. It does not replace the CLI.

## Run locally

Requirements: Node.js 22 or newer.

```bash
npm install
npm run start:web
```

The server listens on `0.0.0.0` and uses the `PORT` environment variable (default `3000`). Start it with `npm start` or `npm run start:web`. Set `TRUST_PROXY=1` only when the hosting proxy overwrites `X-Forwarded-For` with a trusted client address. Set Altare's health check path to `/healthz`.

## Project and source-code upload workflow

1. Upload one project ZIP (maximum 25 MB) or one standalone source file. Direct source uploads accept JavaScript, TypeScript, Python, Java, Kotlin, C#, Go, Rust, PHP, Lua, HTML, CSS and JSON.
2. Bridge extracts ZIP archives with archive path, symlink, file-count and expanded-size checks. A standalone source file is copied into an isolated temporary project folder; individual source files are limited to 16 MB.
3. The existing static analyser reports SDKs, source files and platform-specific features.
4. The web workspace selects a preparation route from the detected SDK, source files and target:
   - Discord.js → Matator: rewrites supported import specifiers and updates `package.json` (creating a minimal manifest when the project does not have one).
   - Python discord.py / Pycord / Nextcord / Disnake → Matator: generates a Bridge requirements file, migration instructions and a safe environment template; it preserves the original Python source.
5. Review every generated or modified file and download the ZIP with the report.

These are **partial preparation routes**, not complete API translations. The JavaScript route does not convert every event, command, permission, interaction, voice feature or external integration. The Python route uses the packaged partial compatibility facade; SDK-specific and unsupported APIs still require manual work. Before reinstalling project dependencies, remove the original Discord SDK entries from dependency manifests and lockfiles because they conflict with Bridge's compatibility namespaces. The project code is never run by the web server.

The active catalogue is available at `GET /api/routes`. It lists only routes that have a corresponding preparation implementation. A recognized language or framework that does not match an active route receives a compatibility diagnosis instead of a fabricated conversion.

## Pasted-code editor and preview

The snippet editor and direct-file upload accept JavaScript, JSX, TypeScript, TSX, Python, Java, Kotlin, C#, Go, Rust, PHP, Lua, HTML, CSS and JSON. It detects likely language from source signatures and file extension, and corrects a conflicting file extension when the code provides a strong signal. The larger editor includes line numbers, local syntax highlighting, scroll synchronization and an expanded editing mode.

The editor can also open or accept a dropped local source file, keeps editing local in the browser, supports Tab indentation and Ctrl+Enter to analyze, and only sends the code after the user explicitly starts analysis. The preview displays original and destination code side by side and allows either side to be copied. For discord.js → Matador it currently changes only recognized package imports to the Bridge compatibility entry point. For Python discord.py-family code, it may recommend the partial Python compatibility facade without rewriting the source. For other languages or target routes, it preserves the original code and returns a diagnostic rather than fabricating a conversion.

**Language detection is not SDK support.** Java, C#, Go, Rust, PHP and Lua snippets can be recognized and inspected, but they do not yet have general runtime adapters for bot migration.

## Upload handling and privacy

- Upload limit: 25 MB for ZIP archives; individual source files are limited to 16 MB.
- Expanded project limit: 120 MB; maximum 4,000 ZIP entries and 16 MB per file.
- Temporary session expiry: 45 minutes.
- Upload concurrency and per-IP upload rate are bounded in process memory.
- `.git`, dependency folders, common build outputs and known secret files are skipped.
- `.env.example`, `.env.sample`, `.env.template` and the generated `.env.bridge.example` are allowed; actual `.env*` files, private-key files, common credential files and package authentication files are excluded.
- Output contains `BIXIE-BRIDGE-REPORT.json` and excludes the temporary backup directory.

Users must remove tokens, passwords, credentials and private data before upload. File-name filtering cannot detect every secret embedded inside source code, JSON, logs or other ordinary files. Do not upload projects unless you have permission to process them.

The upload session is an unguessable capability URL kept in the browser's session storage, not an account system. No project database or persistent object store is configured. Sessions are held in process memory and temporary files; a service restart invalidates them. Run a single instance until shared session storage and authentication are implemented.

## Altare deployment

Create a Node.js application from the `main` branch of this repository and configure:

| Setting | Value |
| --- | --- |
| Node version | 22 or newer |
| Install command | `npm install --omit=dev --no-audit --no-fund` |
| Start command | `npm run start:web` |
| Bind address | `0.0.0.0` |
| Port | Use the `PORT` environment variable provided by the host |

After the application is running and its assigned service hostname responds at `/healthz`, add `bixie-bridge.go.altare.global` as an HTTPS domain in the Altare application networking settings. The hostname is the requested destination; this repository change does not reserve or activate it. Verify the host's domain and TLS status before sharing the URL.

Keep the web service on one instance and use HTTPS. Do not expose a public upload service before reviewing its rate limits, storage lifecycle and acceptable-use/privacy notices. Add authentication and shared private storage before enabling multiple instances or persistent project history.

## API

- `GET /healthz`: service health.
- `GET /api/routes`: active source-to-Matator preparation routes and their limits.
- `POST /api/projects`: multipart upload of one ZIP archive or one supported source-code file; file field `project`, optional `targetPlatform` (`matador` or `discord`).
- `GET /api/projects/:id`: retrieve the temporary analysis session.
- `POST /api/projects/:id/prepare`: run the currently supported preparation, when eligible.
- `GET /api/projects/:id/download`: download the project copy and analysis report.
- `DELETE /api/projects/:id`: immediately remove a temporary session.

The API uses no cookies or cross-origin access. A random 256-bit session identifier is required to access a project session.
