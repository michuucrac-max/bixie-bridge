import test from "node:test";
import assert from "node:assert/strict";
import {
  ActionRowBuilder,
  ButtonBuilder,
  Client,
  Collection,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  CallbackDriver
} from "../src/compat/index.js";

test("CallbackDriver connects, forwards events and dispatches operations", async () => {
  let callbacks;
  const operations = [];
  const driver = new CallbackDriver({
    platform: "matador",
    capabilities: ["messages.create"],
    connect: async value => { callbacks = value; },
    disconnect: async () => { operations.push("disconnect"); },
    request: async (operation, payload) => {
      operations.push({ operation, payload });
      return { id: "message-2" };
    }
  });
  const client = new Client({ driver, intents: [GatewayIntentBits.GuildMessages] });
  const seen = [];
  client.on(Events.MessageCreate, message => seen.push(message));

  await client.login("test-token");
  callbacks.emit(Events.MessageCreate, {
    id: "message-1",
    channel_id: "channel-1",
    content: "hello",
    channel: { id: "channel-1", name: "general" }
  });

  assert.equal(seen.length, 1);
  assert.equal(seen[0].content, "hello");
  assert.equal(seen[0].channel.id, "channel-1");
  await seen[0].reply("reply");
  assert.deepEqual(operations[0], {
    operation: "messages.create",
    payload: { channelId: "channel-1", payload: "reply" }
  });

  await client.destroy();
  assert.equal(operations[1], "disconnect");
  assert.equal(client.isReady(), false);
});

test("compatibility builders return plain serializable payloads", () => {
  const embed = new EmbedBuilder()
    .setTitle("Hello")
    .setDescription("World")
    .setColor(0x8855cc)
    .addFields({ name: "Status", value: "Ready" });

  const button = new ButtonBuilder()
    .setCustomId("confirm")
    .setLabel("Confirm")
    .setStyle(1);

  const row = new ActionRowBuilder().addComponents(button);
  assert.deepEqual(embed.toJSON(), {
    title: "Hello",
    description: "World",
    color: 0x8855cc,
    fields: [{ name: "Status", value: "Ready" }]
  });
  assert.equal(row.toJSON().components[0].custom_id, "confirm");
});

test("Collection implements the commonly used cache helpers", () => {
  const values = new Collection([["a", { active: true }], ["b", { active: false }]]);
  assert.equal(values.find(value => value.active).active, true);
  assert.deepEqual([...values.filter(value => value.active).keys()], ["a"]);
  assert.deepEqual(values.map(value => value.active), [true, false]);
});
