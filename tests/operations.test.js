import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BridgeAdapter, KeyedTaskQueue, createDiagnosticReport, diagnoseProject,
  serverLifecycleEvent, memberLifecycleEvent, reactionLifecycleEvent, evaluatePermissions, Events } from "../src/index.js";

test("per-server queue isolates work and honors priority", async () => {
  const queue = new KeyedTaskQueue({ maxPendingPerKey: 3 });
  const order = []; let release;
  const first = queue.run("a", async () => {
    order.push("a-start"); await new Promise(resolve => { release = resolve; }); order.push("a-end");
  });
  await new Promise(resolve => setImmediate(resolve));
  const low = queue.run("a", () => order.push("a-low"));
  const high = queue.run("a", () => order.push("a-high"), { priority: 5 });
  await queue.run("b", () => order.push("b-task"));
  assert.equal(queue.snapshot().servers.a.queued, 2);
  release(); await Promise.all([first, low, high]);
  assert.deepEqual(order, ["a-start", "b-task", "a-end", "a-high", "a-low"]);
  assert.equal(queue.snapshot().totalPending, 0);
});

test("queue bounds work and rejects pending callbacks when closed", async () => {
  const queue = new KeyedTaskQueue({ maxPendingPerKey: 1 }); let release;
  const running = queue.run("a", () => new Promise(resolve => { release = resolve; }));
  await new Promise(resolve => setImmediate(resolve));
  const queued = queue.run("a", () => "never");
  await assert.rejects(queue.run("a", () => "overflow"), /queue is full/i);
  queue.close(); await assert.rejects(queued, /closed/i); release(); await running;
});

test("diagnostics omit credentials and expose summaries", () => {
  const report = createDiagnosticReport({ platform: "matador", connected: true,
    servers: [{ id: "s1", name: "Community" }], channels: [{ id: "c1" }], counters: { delivered: 4 } });
  assert.equal(report.connection.status, "connected"); assert.equal(report.servers.count, 1);
  assert.equal(report.counters.delivered, 4);
  assert.deepEqual(report.security, { credentials_included: false });
  assert.equal(JSON.stringify(report).toLowerCase().includes("token"), false);
});

test("offline doctor checks package manifests", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bixie-doctor-"));
  try {
    await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "demo", engines: { node: ">=22" } }));
    await writeFile(path.join(root, "pyproject.toml"), "[project]\nname='demo'\n");
    const report = await diagnoseProject(root);
    assert.equal(report.status, "ok");
    assert.ok(report.checks.some(item => item.id === "package_json" && item.status === "ok"));
    assert.ok(report.checks.some(item => item.id === "pyproject_toml" && item.status === "ok"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("server, member and reaction events share the protocol", () => {
  assert.equal(serverLifecycleEvent("discord", "server.updated", { id: "s1" }).source.resource_type, "server");
  assert.equal(memberLifecycleEvent("matador", "member.joined", { id: "u1" }, "s1").source.resource_id, "u1");
  const event = reactionLifecycleEvent("discord", "reaction.added",
    { message_id: "m1", user_id: "u1", emoji: { name: "wave" } }, "s1");
  assert.equal(event.source.resource_type, "reaction"); assert.equal(event.payload.message_id, "m1");
});

test("permission evaluator checks host-resolved bitfields conservatively", () => {
  const ok = evaluatePermissions("discord", String((1n << 3n) | (1n << 28n)), String((1n << 3n) | (1n << 28n)));
  assert.equal(ok.allowed, true);
  const denied = evaluatePermissions("discord", String(1n << 3n), String(1n << 28n));
  assert.equal(denied.allowed, false); assert.deepEqual(denied.missing.granted, ["MANAGE_ROLES"]);
});


test("JavaScript compatibility facade exports lifecycle event names", () => {
  assert.equal(Events.RoleCreate, "roleCreate");
  assert.equal(Events.RoleUpdate, "roleUpdate");
  assert.equal(Events.RoleDelete, "roleDelete");
  assert.equal(Events.GuildMemberAdd, "guildMemberAdd");
  assert.equal(Events.MessageReactionAdd, "messageReactionAdd");
});


test("BridgeAdapter serializes deliveries per target server and tracks diagnostics", async () => {
  let active = 0;
  let maxActive = 0;
  const adapter = new BridgeAdapter({
    sourcePlatform: "discord",
    targetPlatform: "matador",
    resolveTarget: async () => ({
      platform: "matador", server_id: "target-server", resource_type: "server", resource_id: "target-server"
    }),
    translate: async event => ({ payload: event.payload }),
    deliver: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 8));
      active -= 1;
      return { accepted: true };
    }
  });
  const events = [
    serverLifecycleEvent("discord", "server.updated", { id: "source-a" }),
    serverLifecycleEvent("discord", "server.updated", { id: "source-b" })
  ];
  const results = await Promise.all(events.map(event => adapter.handle(event)));
  assert.deepEqual(results.map(item => item.status), ["delivered", "delivered"]);
  assert.equal(maxActive, 1);
  assert.equal(adapter.diagnostics().counters.delivered, 2);
  assert.equal(adapter.diagnostics().queue.totalPending, 0);
});
