import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { MatadorDriver } from "../src/drivers/matador.js";

class FakeWebSocket extends EventEmitter {
  static instances = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    this.readyState = 0;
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

test("MatadorDriver translates message cards, components and command definitions", async () => {
  const requests = [];
  const driver = new MatadorDriver({
    testServerId: "server-1",
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/bot")) return response({ id: "app-1" });
      return response({ id: "created-1", channel_id: "channel-1", content: "ok" });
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
  const commandRequest = requests.at(-1);
  assert.equal(new URL(commandRequest.url).searchParams.get("server"), "server-1");
  assert.deepEqual(JSON.parse(commandRequest.init.body), [{
    name: "ping",
    about: "Check the bot",
    options: [{ name: "name", about: "Name", kind: "text", required: true }]
  }]);
  await driver.disconnect();
});

test("MatadorDriver blocks global command replacement by default", async () => {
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
