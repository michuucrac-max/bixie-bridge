import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { MatadorDriver } from "../src/drivers/matador.js";
import { Client, GatewayIntentBits } from "../src/compat/index.js";

class FakeWebSocket extends EventEmitter {
  static instances = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    this.readyState = 0;
    this.pingCount = 0;
    FakeWebSocket.instances.push(this);
    setImmediate(() => {
      this.readyState = 1;
      this.emit("open");
      this.emit("message", Buffer.from(JSON.stringify({
        t: "READY",
        d: {
          me: { id: "bot-user", username: "bridge-bot" },
          servers: [{
            id: "server-1",
            name: "Test server",
            channels: [{ id: "channel-1", server_id: "server-1", name: "general", kind: "text" }]
          }],
          dms: []
        }
      })));
    });
  }
  ping(callback) {
    this.pingCount += 1;
    callback?.();
  }
  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.emit("close", code, Buffer.from(reason));
  }
}

function response(data, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[name] ?? headers[name.toLowerCase()] ?? null },
    text: async () => data === null ? "" : JSON.stringify(data)
  };
}

test("MatadorDriver authenticates Gateway and normalizes READY and messages", async () => {
  const calls = [];
  const emitted = [];
  const driver = new MatadorDriver({
    testServerId: "server-1",
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return response({ id: "app-1" });
    }
  });

  const ready = await driver.connect({
    token: "matador-test-token",
    emit: (...event) => emitted.push(event)
  });

  assert.equal(ready.user.id, "bot-user");
  assert.equal(ready.guilds[0].id, "server-1");
  assert.equal(emitted[0][0], "ready");
  assert.equal(emitted[0][1].user.id, "bot-user");
  assert.equal(FakeWebSocket.instances.at(-1).options.headers.Authorization, "Bot matador-test-token");
  assert.equal(driver.supports("messages.create"), true);

  FakeWebSocket.instances.at(-1).emit("message", Buffer.from(JSON.stringify({
    t: "MESSAGE_CREATE",
    d: { id: "message-1", channel_id: "channel-1", content: "Hello", author: { id: "user-1" } }
  })));
  assert.equal(emitted.at(-1)[0], "messageCreate");
  assert.equal(emitted.at(-1)[1].content, "Hello");

  await driver.disconnect();
  assert.equal(driver.connected, false);
  assert.equal(driver.token, null);
  assert.equal(calls[0].url.endsWith("/api/v1/bot"), true);
});

test("MatadorDriver keeps guild and channel caches isolated across server lifecycle events", async () => {
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => response({ id: "app-1" })
  });
  await driver.connect({ token: "token", emit: () => {} });

  const socket = FakeWebSocket.instances.at(-1);
  const send = (t, d) => socket.emit("message", Buffer.from(JSON.stringify({ t, d })));

  assert.equal(driver.servers.has("server-1"), true);
  assert.equal(driver.channels.has("channel-1"), true);

  send("SERVER_CREATE", {
    id: "server-2",
    name: "Second server",
    channels: [{ id: "channel-2", server_id: "server-2", name: "general" }]
  });
  assert.equal(driver.servers.has("server-2"), true);
  assert.equal(driver.channels.has("channel-2"), true);

  send("SERVER_UPDATE", {
    id: "server-2",
    name: "Second server renamed",
    channels: [{ id: "channel-3", server_id: "server-2", name: "updates" }]
  });
  assert.equal(driver.channels.has("channel-2"), false);
  assert.equal(driver.channels.has("channel-3"), true);

  send("SERVER_DELETE", { id: "server-2" });
  assert.equal(driver.servers.has("server-2"), false);
  assert.equal(driver.channels.has("channel-3"), false);
  assert.equal(driver.servers.has("server-1"), true);
  assert.equal(driver.channels.has("channel-1"), true);

  await driver.disconnect();
});

test("MatadorDriver translates messages and creates commands independently in several servers", async () => {
  const requests = [];
  const driver = new MatadorDriver({
    testServerIds: ["server-1", "server-2"],
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/bot")) return response({ id: "app-1" });
      if (path.endsWith("/commands") && init.method === "GET") return response([]);
      return response({ id: "created-1" });
    }
  });
  await driver.connect({ token: "token", emit: () => {} });

  await driver.request("messages.create", {
    channelId: "channel-1",
    payload: {
      content: "Hello",
      embeds: [{ title: "Card", description: "Body", color: 0x8855cc }],
      components: [{
        type: 1,
        components: [{ type: 2, custom_id: "accept", label: "Accept", style: 1 }]
      }]
    }
  });
  const messageRequest = requests.at(-1);
  const messageBody = JSON.parse(messageRequest.init.body);
  assert.equal(messageBody.content, "Hello");
  assert.equal(messageBody.cards[0].title, "Card");
  assert.equal(messageBody.buttons[0].id, "accept");

  await driver.request("commands.sync", {
    commands: [{
      name: "ping",
      description: "Check the bot",
      options: [{ name: "name", description: "Name", type: 3, required: true }]
    }]
  });
  const commandRequests = requests.filter(item =>
    new URL(item.url).pathname.endsWith("/commands") && item.init.method === "POST"
  );
  assert.equal(commandRequests.length, 2);
  assert.deepEqual(commandRequests.map(item => JSON.parse(item.init.body)), [
    {
      name: "ping",
      about: "Check the bot",
      options: [{ name: "name", about: "Name", kind: "text", required: true }],
      server_id: "server-1"
    },
    {
      name: "ping",
      about: "Check the bot",
      options: [{ name: "name", about: "Name", kind: "text", required: true }],
      server_id: "server-2"
    }
  ]);
  assert.equal(commandRequests.every(item => !new URL(item.url).searchParams.has("server")), true);
  await driver.disconnect();
});

test("MatadorDriver blocks global command registration by default", async () => {
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => response({ id: "app-1" })
  });
  await driver.connect({ token: "token", emit: () => {} });
  await assert.rejects(
    driver.request("commands.sync", { commands: [] }),
    /Command sync is blocked/
  );
  await driver.disconnect();
});

test("MatadorDriver detects scoped conflicts before writing to any server", async () => {
  const requests = [];
  const driver = new MatadorDriver({
    testServerIds: ["server-1", "server-2"],
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/bot")) return response({ id: "app-1" });
      if (path.endsWith("/commands") && init.method === "GET") {
        return response([{
          name: "ping", about: "Different description", options: [], server_id: "server-2"
        }]);
      }
      return response({ id: "should-not-be-created" });
    }
  });
  await driver.connect({ token: "token", emit: () => {} });
  await assert.rejects(
    driver.request("commands.sync", {
      commands: [{ name: "ping", description: "Ping", options: [] }]
    }),
    /server server-2 already has a different command/
  );
  assert.equal(requests.filter(item =>
    new URL(item.url).pathname.endsWith("/commands") && item.init.method === "POST"
  ).length, 0);
  await driver.disconnect();
});

test("MatadorDriver uses explicit unsupported-operation failures", async () => {
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => response({ id: "app-1" })
  });
  await driver.connect({ token: "token", emit: () => {} });
  await assert.rejects(
    driver.request("messages.create", { channelId: "channel-1", payload: { files: ["report.pdf"] } }),
    /File and attachment transfer is not implemented/
  );
  await driver.disconnect();
});


test("MatadorDriver sends periodic Gateway heartbeats and clears its timer", async () => {
  const driver = new MatadorDriver({
    heartbeatMs: 5,
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => response({ id: "app-1" })
  });
  await driver.connect({ token: "token", emit: () => {} });
  const socket = FakeWebSocket.instances.at(-1);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(socket.pingCount >= 1);
  assert.ok(driver.heartbeatTimer);
  await driver.disconnect();
  assert.equal(driver.heartbeatTimer, null);
});

test("MatadorDriver authenticates interaction replies with the interaction token", async () => {
  const requests = [];
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).endsWith("/bot")) return response({ id: "app-1" });
      return response({ accepted: true });
    }
  });
  await driver.connect({ token: "bot-token", emit: () => {} });
  await driver.request("interactions.reply", {
    interactionId: "interaction-1",
    interactionToken: "interaction-secret",
    payload: { content: "Hello", private: true }
  });
  const request = requests.at(-1);
  assert.equal(new URL(request.url).pathname, "/api/v1/interactions/interaction-1/interaction-secret");
  assert.deepEqual(JSON.parse(request.init.body), { content: "Hello", private: true });
  await driver.disconnect();
});


test("READY handlers can immediately call the Matador driver", async () => {
  const requests = [];
  const driver = new MatadorDriver({
    testServerId: "server-1",
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).endsWith("/bot")) return response({ id: "app-1" });
      return response([]);
    }
  });
  const client = new Client({
    driver,
    intents: [GatewayIntentBits.Guilds]
  });
  let registration;
  client.once("ready", () => {
    registration = client.application.commands.set([
      { name: "ping", description: "Ping the bot", options: [] }
    ]);
  });
  await client.login("token");
  await registration;
  assert.ok(requests.some(item => new URL(item.url).pathname === "/api/v1/apps/app-1/commands"));
  await client.destroy();
});
