import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { MatadorDriver } from "../src/drivers/matador.js";
import { Client, GatewayIntentBits } from "../src/compat/index.js";

class FakeWebSocket extends EventEmitter {
  static instances = [];
  static readyData = null;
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
      const readyData = FakeWebSocket.readyData || {
        me: { id: "bot-user", username: "bridge-bot" },
        servers: [{
          id: "server-1",
          name: "Test server",
          channels: [{ id: "channel-1", server_id: "server-1", name: "general", kind: "text" }]
        }],
        dms: []
      };
      this.emit("message", Buffer.from(JSON.stringify({ t: "READY", d: readyData })));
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

class UnauthorizedWebSocket extends EventEmitter {
  constructor() {
    super();
    this.readyState = 0;
    setImmediate(() => {
      this.emit("unexpected-response", {}, {
        statusCode: 401,
        resume() {}
      });
    });
  }
  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.emit("close", code, Buffer.from(reason));
  }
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
  const readyEvent = emitted.find(([name]) => name === "ready");
  assert.ok(readyEvent);
  assert.equal(readyEvent[1].user.id, "bot-user");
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

test("MatadorDriver fails fast on rejected Gateway authentication without retrying", async () => {
  let gatewayAttempts = 0;
  const driver = new MatadorDriver({
    reconnectBaseDelayMs: 100,
    reconnectMaxAttempts: 5,
    WebSocketImpl: class extends UnauthorizedWebSocket {
      constructor(...args) {
        super(...args);
        gatewayAttempts += 1;
      }
    },
    fetchImpl: async () => response({ id: "app-1" })
  });

  await assert.rejects(
    driver.connect({ token: "bad-token", emit: () => {} }),
    error => error.status === 401 && /HTTP 401/.test(error.message)
  );
  assert.equal(gatewayAttempts, 1);
  assert.equal(driver.connected, false);
  assert.equal(driver.token, null);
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

  send("SERVER_UPDATE", {
    id: "server-2",
    description: "Partial server update"
  });
  assert.equal(driver.servers.get("server-2").name, "Second server renamed");
  assert.equal(driver.servers.get("server-2").channels[0].id, "channel-3");
  assert.equal(driver.channels.has("channel-3"), true);

  send("SERVER_DELETE", { id: "server-2" });
  assert.equal(driver.servers.has("server-2"), false);
  assert.equal(driver.channels.has("channel-3"), false);
  assert.equal(driver.servers.has("server-1"), true);
  assert.equal(driver.channels.has("channel-1"), true);

  await driver.disconnect();
});

test("MatadorDriver discovers all servers and syncs commands without configured IDs", async () => {
  const requests = [];
  const logs = [];
  FakeWebSocket.readyData = {
    me: { id: "bot-user", username: "bridge-bot" },
    servers: [
      { id: "server-a", name: "A", channels: [] },
      { id: "server-b", name: "B", channels: [] }
    ],
    dms: []
  };
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    onLog: entry => logs.push(entry),
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).endsWith("/bot")) return response({ id: "app-1" });
      if (new URL(String(url)).pathname.endsWith("/commands") && init.method === "GET") return response([]);
      return response({ id: "created" });
    }
  });
  try {
    await driver.connect({ token: "token", emit: () => {} });
    await driver.request("commands.sync", {
      commands: [{ name: "ping", description: "Ping", options: [] }]
    });
    const firstWave = requests.filter(item =>
      new URL(item.url).pathname.endsWith("/commands") && item.init.method === "POST"
    );
    assert.deepEqual(firstWave.map(item => JSON.parse(item.init.body).server_id), ["server-a", "server-b"]);

    const socket = FakeWebSocket.instances.at(-1);
    socket.emit("message", Buffer.from(JSON.stringify({
      t: "SERVER_CREATE",
      d: { id: "server-c", name: "C", channels: [] }
    })));
    await new Promise(resolve => setTimeout(resolve, 0));
    const allCreates = requests.filter(item =>
      new URL(item.url).pathname.endsWith("/commands") && item.init.method === "POST"
    );
    assert.deepEqual(allCreates.map(item => JSON.parse(item.init.body).server_id), [
      "server-a", "server-b", "server-c"
    ]);
    assert.ok(logs.some(entry => entry.event === "commands_synchronized"));
    assert.ok(logs.some(entry => entry.event === "server_discovered"));
  } finally {
    await driver.disconnect();
    FakeWebSocket.readyData = null;
  }
});

test("MatadorDriver reconnects after an unexpected Gateway close and can be stopped", async () => {
  const emitted = [];
  const before = FakeWebSocket.instances.length;
  const driver = new MatadorDriver({
    reconnectBaseDelayMs: 100,
    reconnectMaxDelayMs: 100,
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => response({ id: "app-1" })
  });
  await driver.connect({ token: "token", emit: (...event) => emitted.push(event) });
  const firstSocket = FakeWebSocket.instances.at(-1);
  firstSocket.close(4000, "simulated interruption");
  await new Promise(resolve => setTimeout(resolve, 180));

  assert.equal(FakeWebSocket.instances.length, before + 2);
  assert.equal(driver.connected, true);
  assert.ok(emitted.some(([name]) => name === "disconnect"));
  assert.ok(emitted.some(([name]) => name === "reconnecting"));
  assert.ok(emitted.some(([name]) => name === "reconnected"));

  await driver.disconnect();
  const afterDisconnect = FakeWebSocket.instances.length;
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(FakeWebSocket.instances.length, afterDisconnect);
  assert.equal(driver.connected, false);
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
  FakeWebSocket.readyData = {
    me: { id: "bot-user", username: "bridge-bot" },
    servers: [],
    dms: []
  };
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async url => response(
      String(url).endsWith("/commands") ? [] : { id: "app-1" }
    )
  });
  try {
    await driver.connect({ token: "token", emit: () => {} });
    await assert.rejects(
      driver.request("commands.sync", { commands: [] }),
      /No Matador servers have been discovered yet/
    );
    await driver.disconnect();
  } finally {
    FakeWebSocket.readyData = null;
  }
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


test("MatadorDriver queues API writes by discovered server and exposes safe diagnostics", async () => {
  let active = 0;
  let maxActive = 0;
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      if (String(url).endsWith("/bot")) return response({ id: "app-1" });
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 8));
      active -= 1;
      return response({ id: "created" });
    }
  });
  try {
    await driver.connect({ token: "diagnostic-secret", emit: () => {} });
    await Promise.all([
      driver.request("messages.create", { channelId: "channel-1", payload: { content: "one" } }),
      driver.request("messages.create", { channelId: "channel-1", payload: { content: "two" } })
    ]);
    assert.equal(maxActive, 1);
    const report = driver.diagnostics();
    assert.equal(report.connection.status, "connected");
    assert.equal(report.servers.count, 1);
    assert.equal(report.queue.totalPending, 0);
    assert.equal(JSON.stringify(report).includes("diagnostic-secret"), false);
    assert.equal(report.security.credentials_included, false);
  } finally {
    await driver.disconnect();
  }
});

test("MatadorDriver retries 429 responses and applies bucket cooldowns", async () => {
  let writes = 0;
  const driver = new MatadorDriver({
    maxRetries: 1,
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      if (String(url).endsWith("/bot")) return response({ id: "app-1" });
      if (init.method === "POST") {
        writes += 1;
        if (writes === 1) return response({ message: "slow down" }, {
          status: 429, headers: { "Retry-After": "0.001" }
        });
      }
      return response({ id: "created" });
    }
  });
  try {
    await driver.connect({ token: "token", emit: () => {} });
    const result = await driver.request("messages.create", {
      channelId: "channel-1", payload: { content: "retry me" }
    });
    assert.equal(result.id, "created");
    assert.equal(writes, 2);
    assert.equal(driver.diagnostics().counters.rateLimitResponses, 1);
  } finally {
    await driver.disconnect();
  }
});

test("MatadorDriver forwards expanded channel, role, member and reaction Gateway events", async () => {
  const emitted = [];
  const driver = new MatadorDriver({
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => response({ id: "app-1" })
  });
  await driver.connect({ token: "token", emit: (...args) => emitted.push(args) });
  const socket = FakeWebSocket.instances.at(-1);
  for (const name of ["CHANNEL_UPDATE", "ROLE_CREATE", "ROLE_UPDATE", "ROLE_DELETE",
    "MEMBER_JOIN", "MEMBER_UPDATE", "MEMBER_ROLE_UPDATE", "MEMBER_LEAVE", "REACTION_ADD", "REACTION_REMOVE"]) {
    socket.emit("message", Buffer.from(JSON.stringify({ t: name, d: { id: name.toLowerCase() } })));
  }
  assert.deepEqual(emitted.slice(-10).map(item => item[0]), [
    "channelUpdate", "roleCreate", "roleUpdate", "roleDelete", "guildMemberAdd",
    "guildMemberUpdate", "guildMemberUpdate", "guildMemberRemove",
    "messageReactionAdd", "messageReactionRemove"
  ]);
  await driver.disconnect();
});
