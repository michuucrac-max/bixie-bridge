# Universal file and attachment transfer

Bixie Bridge 0.4.0 provides a platform-neutral streaming transfer manager. Native connectors remain responsible for authenticated source downloads and destination uploads.

## Generate the Bridge files

From the bot project directory:

~~~sh
npx bixie-bridge install . --from discord --to matador --language javascript
~~~

Use `--language python` or `--language both` to generate the other entry point. The installer creates:

- `bixie-bridge.config.json`: platform identifiers, file limits and MIME filters.
- `bixie-bridge.js` or `bixie-bridge.py`: a separate Bridge entry file.

Existing files are preserved unless `--force` is passed. You can create these files before the bot connects. Keep tokens out of both generated files.

## Connector responsibilities

JavaScript source connector:

~~~js
const source = {
  async connect({ onEvent }) {
    // Subscribe to the native SDK and forward normalized protocol events.
  },
  async disconnect() {},
  async downloadAttachment(attachment, context) {
    // Return Buffer, Uint8Array, a Node readable stream or an async iterable.
  }
};
~~~

JavaScript target connector:

~~~js
const target = {
  async connect() {},
  async disconnect() {},
  async resolveTarget(sourceRef, event) {
    return { platform: "matador", server_id: "destination-server", resource_type: "channel", resource_id: "destination-channel" };
  },
  async translate(event, targetRef) {
    return { payload: { content: event.payload.content }, attachments: event.payload.attachments ?? [] };
  },
  async uploadAttachment({ filename, contentType, stream, idempotencyKey, context }) {
    // Consume the stream and return the destination platform's attachment reference.
  },
  async deliver(context) {
    // Deliver context.translation.payload and context.translation.attachments.
  }
};
~~~

Python uses snake_case methods and async functions. Its source `connect(on_event=...)` receives the callback; its source `download_attachment` returns bytes, a file-like object or an iterable of byte chunks. The destination `upload_attachment` must consume the async iterator in `payload["stream"]` before returning.

The generated JavaScript entry file is used like this:

~~~js
import { createBridge } from "./bixie-bridge.js";
import { sourceDriver, targetDriver } from "./platform-drivers.js";

const bridge = createBridge({ source: sourceDriver, target: targetDriver });
await bridge.connect();
~~~

## Transfer pipeline

1. The source platform emits a message and exposes attachment metadata.
2. The connector normalizes the event and attachment descriptors.
3. Bridge validates the event and resolves the destination resource.
4. The manager requests the source connector's download stream.
5. It counts bytes and calculates SHA-256 while streaming to the destination connector.
6. The target connector uploads the stream and returns a native attachment reference.
7. Bridge replaces the source attachment descriptors with destination references, then calls the normal message delivery callback.

File contents are not embedded in the event JSON envelope.

## Defaults

- 25 MiB maximum per file.
- 50 MiB maximum across one message.
- 10 attachments per message.
- One retry by default, only for errors marked retryable or known transient HTTP statuses.
- Stable idempotency key reused for retry attempts.

The config uses byte counts. `allowedMimeTypes` can be `null` or a list such as `["image/*", "application/pdf"]`.

## Safety and platform limits

Bridge normalizes file names and rejects path separators/control characters, invalid MIME types, invalid sizes, and malformed SHA-256 values. Actual downloaded byte counts and optional checksums are verified. The destination connector should use the supplied idempotency key where its API supports idempotent uploads.

Connectors must validate native attachment IDs and URLs and must not fetch arbitrary user-supplied URLs without an allow-list or provider check. Bridge does not fetch URLs itself. Tokens and file contents are excluded from Bridge logs and diagnostics.

The engine is universal in its interface, not in its provider coverage: each source and destination needs native connector methods. The current built-in Matador driver does not yet have a verified native attachment uploader, so generic transfer support alone does not mean file transfer is live for every Matador bot.
