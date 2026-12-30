import test from "node:test";
import DiscordDefault from "../src/compat/discord.js";
import * as RootBridge from "../src/index.js";
import assert from "node:assert/strict";
import {
  ActionRowBuilder,
  ApplicationCommandOptionType,
  ButtonBuilder,
  BridgeInteraction,
  Client,
  Collection,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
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

test("connect-time events can immediately call the connected driver", async () => {
  let handled;
  const driver = new CallbackDriver({
    platform: "matador",
    capabilities: ["messages.create"],
    connect: async ({ emit }) => {
      emit("messageCreate", {
        id: "startup-message",
        channel_id: "channel-startup",
        content: "ready",
        channel: { id: "channel-startup" }
      });
    },
    request: async operation => {
      handled = operation;
      return { id: "reply-created" };
    }
  });
  const client = new Client({ driver });
  client.on("messageCreate", message => message.reply("startup reply"));
  await client.login("token");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(handled, "messages.create");
  await client.destroy();
});

test("interaction facade reads options and routes reply lifecycle", async () => {
  const calls = [];
  const driver = new CallbackDriver({
    platform: "matador",
    capabilities: [
      "interactions.reply",
      "interactions.defer",
      "interactions.edit_reply",
      "interactions.follow_up"
    ],
    connect: async () => {},
    request: async (operation, payload) => {
      calls.push({ operation, payload });
      return { accepted: true };
    }
  });
  const client = new Client({ driver });
  let interaction;
  client.on(Events.InteractionCreate, value => { interaction = value; });
  await client.login("token");

  client._receive(Events.InteractionCreate, {
    id: "interaction-1",
    type: 2,
    command_name: "greet",
    channel_id: "channel-1",
    options: [{ name: "name", type: "string", value: "Bixie" }]
  });

  assert.ok(interaction instanceof BridgeInteraction);
  assert.equal(interaction.isChatInputCommand(), true);
  assert.equal(interaction.commandName, "greet");
  assert.equal(interaction.options.getString("name"), "Bixie");
  await interaction.deferReply({ ephemeral: true });
  await interaction.editReply({ content: "Hello Bixie" });
  await interaction.followUp({ content: "Done" });
  assert.deepEqual(calls.map(call => call.operation), [
    "interactions.defer",
    "interactions.edit_reply",
    "interactions.follow_up"
  ]);
  assert.equal(interaction.deferred, true);
  assert.equal(interaction.replied, true);
  await client.destroy();
});

test("declared capabilities reject operations that the driver does not support", async () => {
  const driver = new CallbackDriver({
    platform: "matador",
    capabilities: ["messages.create"],
    connect: async () => {},
    request: async () => ({})
  });
  await driver.connect({});
  await assert.rejects(
    driver.request("channels.delete", { channelId: "channel-1" }),
    /does not declare support/
  );
  await driver.disconnect();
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


test("SlashCommandBuilder creates Discord-shaped option definitions", () => {
  const command = new SlashCommandBuilder()
    .setName("greet")
    .setDescription("Greet a person")
    .addStringOption(option => option
      .setName("name")
      .setDescription("Who to greet")
      .setRequired(true)
      .addChoices({ name: "Bixie", value: "bixie" }));

  assert.deepEqual(command.toJSON(), {
    type: 1,
    options: [{
      type: ApplicationCommandOptionType.String,
      name: "name",
      description: "Who to greet",
      required: true,
      choices: [{ name: "Bixie", value: "bixie" }]
    }],
    name: "greet",
    description: "Greet a person"
  });
});

test("Client can select the Matador driver from environment without source changes", () => {
  const previousTarget = process.env.BIXIE_BRIDGE_TARGET;
  const previousServer = process.env.MATADOR_TEST_SERVER_ID;
  try {
    process.env.BIXIE_BRIDGE_TARGET = "matador";
    process.env.MATADOR_TEST_SERVER_ID = "safe-test-server";
    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    assert.equal(client.driver.constructor.name, "MatadorDriver");
    assert.equal(client.driver.testServerId, "safe-test-server");
  } finally {
    if (previousTarget === undefined) delete process.env.BIXIE_BRIDGE_TARGET;
    else process.env.BIXIE_BRIDGE_TARGET = previousTarget;
    if (previousServer === undefined) delete process.env.MATADOR_TEST_SERVER_ID;
    else process.env.MATADOR_TEST_SERVER_ID = previousServer;
  }
});


test("compatibility API is exposed through named and default package exports", () => {
  assert.equal(DiscordDefault.Client, Client);
  assert.equal(RootBridge.Client, Client);
  assert.equal(RootBridge.default.Client, Client);
  assert.equal(typeof RootBridge.SlashCommandBuilder, "function");
});
