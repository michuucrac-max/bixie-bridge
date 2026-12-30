import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AttachmentTransferManager,
  createUniversalBridge,
  installBridgeScaffold,
  createBridgeConfig
} from "../src/universal.js";
import { createEnvelope } from "../src/core/envelope.js";

async function collect(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

test("transfers a file using connector callbacks and verifies its size and checksum", async () => {
  let uploaded;
  const manager = new AttachmentTransferManager({
    download: async () => Buffer.from("universal"),
    upload: async ({ stream, filename, idempotencyKey }) => {
      uploaded = { data: await collect(stream), filename, idempotencyKey };
      return { id: "destination-file" };
    }
  });
  const result = await manager.transferMany([
    { id: "source-file", filename: "hello.txt", content_type: "text/plain", size: 9 }
  ], { event: { event_id: "event-1" }, target: { server_id: "target-1", resource_id: "channel-1" } });
  assert.equal(uploaded.data.toString(), "universal");
  assert.equal(uploaded.filename, "hello.txt");
  assert.ok(uploaded.idempotencyKey);
  assert.equal(result[0].attachment.id, "destination-file");
  assert.equal(result[0].size, 9);
});

test("rejects unsafe filenames, over-limit bytes and missing stream consumption", async () => {
  const manager = new AttachmentTransferManager({
    download: async () => Buffer.alloc(10),
    upload: async ({ stream }) => collect(stream),
    maxFileSizeBytes: 8,
    maxTotalBytes: 16
  });
  await assert.rejects(manager.transferMany([{ filename: "../secret.txt" }]), /path separators/);
  await assert.rejects(manager.transferMany([{ filename: "large.bin" }]), /exceeds configured limits/);
  const unconsumed = new AttachmentTransferManager({
    download: async () => Buffer.from("file"),
    upload: async () => ({ id: "not-consumed" })
  });
  await assert.rejects(unconsumed.transferMany([{ filename: "file.txt" }]), /consuming the full file stream/);
});

test("createUniversalBridge connects connectors and transfers attachments before delivery", async () => {
  let listener;
  let delivery;
  let targetConnected = false;
  const source = {
    async connect({ onEvent }) { listener = onEvent; },
    async disconnect() {},
    async downloadAttachment() { return Buffer.from("file-data"); }
  };
  const target = {
    async connect() { targetConnected = true; },
    async disconnect() {},
    async resolveTarget() { return { platform: "telegram", server_id: "t1", resource_type: "channel", resource_id: "c1" }; },
    async translate(event) { return { payload: { text: event.payload.text }, attachments: [{ id: "f1", filename: "data.txt", size: 9 }] }; },
    async uploadAttachment({ stream, filename }) { return { id: "remote-file", filename, bytes: (await collect(stream)).length }; },
    async deliver(context) { delivery = context.translation; return { id: "message-1" }; }
  };
  const bridge = createUniversalBridge({
    source, target, sourcePlatform: "matrix", targetPlatform: "telegram",
    config: { attachments: { enabled: true } }
  });
  await bridge.connect();
  assert.equal(targetConnected, true);
  await listener(createEnvelope({
    event_type: "message.created",
    source: { platform: "matrix", server_id: "m1", resource_type: "message", resource_id: "e1" },
    payload: { text: "hello" }
  }));
  assert.equal(delivery.attachments[0].id, "remote-file");
  assert.equal(delivery.attachment_transfer.total_bytes, 9);
  assert.equal(bridge.diagnostics().files.stats.transferred, 1);
  await bridge.close();
});

test("installer creates a separate manifest and bridge entry without overwriting files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bixie-bridge-install-"));
  try {
    const first = await installBridgeScaffold(root, { language: "both", sourcePlatform: "matrix", targetPlatform: "telegram" });
    assert.equal(first.created.length, 3);
    const config = JSON.parse(await readFile(path.join(root, "bixie-bridge.config.json"), "utf8"));
    assert.equal(config.source.platform, "matrix");
    assert.match(await readFile(path.join(root, "bixie-bridge.js"), "utf8"), /createUniversalBridge/);
    const second = await installBridgeScaffold(root, { language: "both" });
    assert.equal(second.created.length, 0);
    assert.equal(second.skipped.length, 3);
    const custom = createBridgeConfig({ sourcePlatform: "custom.platform", targetPlatform: "target-platform" });
    assert.equal(custom.target.platform, "target-platform");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
