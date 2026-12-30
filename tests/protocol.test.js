import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  BridgeValidationError,
  createEnvelope,
  validateEnvelope,
  EventDeduplicator,
  IdentityMap,
  translateDiscordPermissions,
  translateMatadorPermissions,
  discordRoleToMatador,
  matadorRoleToDiscord,
  discordChannelTypeToMatadorKind,
  matadorChannelKindToDiscordType,
  discordMessageToMatadorCards,
  matadorMessageToDiscordPayload
} from "../src/index.js";

test("creates and validates a versioned event envelope", () => {
  const event = createEnvelope({
    event_type: "role.updated",
    source: { platform: "discord", server_id: "server-1", resource_type: "role", resource_id: "role-1" },
    payload: { name: "Helpers" }
  });
  assert.equal(event.spec, "bixie-bridge");
  assert.equal(event.version, 1);
  assert.equal(validateEnvelope(event), event);
});

test("rejects malformed envelopes", () => {
  assert.throws(() => validateEnvelope({}), BridgeValidationError);
  assert.throws(() => createEnvelope({
    event_type: "guild.nuked",
    source: { platform: "discord", server_id: "s1", resource_type: "role", resource_id: "r1" },
    payload: {}
  }), BridgeValidationError);
});

test("translates Discord permission bits to Matador positions and back", () => {
  const toMatador = translateDiscordPermissions(String(1n << 3n));
  assert.equal(toMatador.bitfield, "1");
  assert.deepEqual(toMatador.translated, ["ADMIN"]);
  assert.deepEqual(toMatador.unsupported, []);

  const back = translateMatadorPermissions("1");
  assert.equal(back.bitfield, "8");
  assert.deepEqual(back.translated, ["ADMINISTRATOR"]);

  const unsupported = translateDiscordPermissions(String(1n << 12n));
  assert.deepEqual(unsupported.unsupported, ["BIT_12"]);
  assert.equal(unsupported.bitfield, "0");
});

test("rejects unsafe numeric permission values", () => {
  assert.throws(() => translateDiscordPermissions(-1), TypeError);
  assert.throws(() => translateDiscordPermissions(Number.MAX_SAFE_INTEGER + 1), TypeError);
  assert.throws(() => translateDiscordPermissions("1.5"), TypeError);
});

test("converts roles without leaking bridge-only metadata into API payload", () => {
  const result = discordRoleToMatador({
    id: "d-role",
    name: "Helpers",
    permissions: (1n << 3n) | (1n << 28n),
    color: 0x8b5cf6,
    hoist: true,
    mentionable: false,
    position: 7
  });
  assert.equal(result.payload.name, "Helpers");
  assert.equal(result.payload.permissions, String((1n << 0n) | (1n << 2n)));
  assert.equal(result.payload.color, "#8B5CF6");
  assert.equal(result.metadata.source_id, "d-role");

  const reverse = matadorRoleToDiscord({
    id: "m-role",
    name: "Helpers",
    permissions: result.payload.permissions,
    color: result.payload.color
  });
  assert.equal(reverse.payload.permissions, String((1n << 3n) | (1n << 28n)));
  assert.equal(reverse.payload.color, 0x8b5cf6);
});

test("maps supported channel kinds and marks unknown types", () => {
  assert.equal(discordChannelTypeToMatadorKind(4), "category");
  assert.equal(discordChannelTypeToMatadorKind(16), "forum");
  assert.equal(discordChannelTypeToMatadorKind(1), null);
  assert.equal(matadorChannelKindToDiscordType("stage"), 13);
  assert.equal(matadorChannelKindToDiscordType("unknown"), null);
});

test("converts Discord message text and embeds into Matador cards", () => {
  const result = discordMessageToMatadorCards({
    id: "msg-1",
    channelId: "chan-1",
    author: { id: "user-1", username: "Nachi" },
    content: "Hello from Discord",
    embeds: [{ title: "Notice", description: "Welcome!", color: 0x8b5cf6 }],
    attachments: [{ id: "f1", name: "hello.txt", contentType: "text/plain", size: 4, url: "https://files.example/hello.txt" }]
  });
  assert.equal(result.cards.length, 2);
  assert.equal(result.cards[0].text, "Hello from Discord");
  assert.equal(result.cards[1].title, "Notice");
  assert.equal(result.cards[1].color, "#8B5CF6");
  assert.equal(result.attachments[0].filename, "hello.txt");
});

test("converts Matador cards into a Discord-compatible payload", () => {
  const result = matadorMessageToDiscordPayload({
    id: "m-msg-1",
    channel_id: "m-chan",
    cards: [{ title: "Notice", text: "Welcome!", color: "#8B5CF6", fields: [{ name: "Status", value: "Ready" }] }]
  });
  assert.equal(result.payload.embeds[0].title, "Notice");
  assert.equal(result.payload.embeds[0].description, "Welcome!");
  assert.equal(result.payload.embeds[0].color, 0x8b5cf6);
  assert.equal(result.payload.embeds[0].fields[0].name, "Status");
});

test("deduplicates an event ID within the TTL window", () => {
  const dedupe = new EventDeduplicator({ ttlMs: 100, maxEntries: 5 });
  assert.equal(dedupe.hasOrRemember("event-1", 1000), false);
  assert.equal(dedupe.hasOrRemember("event-1", 1050), true);
  assert.equal(dedupe.hasOrRemember("event-1", 1200), false);
});

test("persists reciprocal source-to-target identity links", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bixie-bridge-test-"));
  const file = path.join(directory, "links.json");
  const discordRef = { platform: "discord", server_id: "g1", resource_type: "role", resource_id: "d1" };
  const matadorRef = { platform: "matador", server_id: "s1", resource_type: "role", resource_id: "m1" };

  try {
    const map = await new IdentityMap(file).load();
    await map.link(discordRef, matadorRef);
    assert.deepEqual(map.resolve(discordRef), matadorRef);
    assert.deepEqual(map.resolve(matadorRef), discordRef);

    const reloaded = await new IdentityMap(file).load();
    assert.deepEqual(reloaded.resolve(discordRef), matadorRef);
    assert.equal(await reloaded.unlink(matadorRef), true);
    assert.equal(reloaded.resolve(discordRef), null);
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(saved.links, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("BridgeAdapter resolves destination IDs, delivers once and reports duplicates", async () => {
  const { BridgeAdapter } = await import("../src/index.js");
  const delivered = [];
  const processed = new Set();
  const adapter = new BridgeAdapter({
    sourcePlatform: "discord",
    targetPlatform: "matador",
    resolveTarget: async source => ({
      platform: "matador",
      server_id: "m-server",
      resource_type: "channel",
      resource_id: "m-channel"
    }),
    translate: async event => ({ payload: event.payload, warnings: ["example_warning"] }),
    deliver: async context => {
      delivered.push(context);
      return { id: "receipt-1" };
    },
    hasProcessed: async eventId => processed.has(eventId),
    recordProcessed: async eventId => processed.add(eventId)
  });
  const event = createEnvelope({
    event_id: "adapter-event-1",
    event_type: "message.created",
    source: { platform: "discord", server_id: "d-server", resource_type: "message", resource_id: "d-message" },
    payload: { text: "hello" }
  });

  const first = await adapter.handle(event);
  assert.equal(first.status, "delivered");
  assert.equal(first.target.resource_id, "m-channel");
  assert.deepEqual(first.warnings, ["example_warning"]);
  assert.equal(delivered.length, 1);
  assert.equal((await adapter.handle(event)).status, "duplicate");
  assert.equal(delivered.length, 1);
});

test("BridgeAdapter releases an event ID when delivery fails so it can retry", async () => {
  const { BridgeAdapter } = await import("../src/index.js");
  let attempts = 0;
  const adapter = new BridgeAdapter({
    sourcePlatform: "matador",
    targetPlatform: "discord",
    resolveTarget: async source => ({
      platform: "discord", server_id: "d-server",
      resource_type: "channel", resource_id: "d-channel"
    }),
    translate: async () => ({ payload: { content: "hello" } }),
    deliver: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary API failure");
      return { id: "discord-message" };
    }
  });
  const event = createEnvelope({
    event_id: "retry-event-1",
    event_type: "message.created",
    source: { platform: "matador", server_id: "m-server", resource_type: "message", resource_id: "m-message" },
    payload: { text: "hello" }
  });

  await assert.rejects(adapter.handle(event), /temporary API failure/);
  assert.equal((await adapter.handle(event)).status, "delivered");
  assert.equal(attempts, 2);
});
