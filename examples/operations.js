import {
  BridgeAdapter,
  KeyedTaskQueue,
  evaluatePermissions,
  serverLifecycleEvent
} from "bixie-bridge";

const queue = new KeyedTaskQueue({
  minIntervalMs: 50,
  maxPendingPerKey: 100,
  maxPendingTotal: 1000
});

const bridge = new BridgeAdapter({
  sourcePlatform: "discord",
  targetPlatform: "matador",
  queue,
  resolveTarget: async () => ({
    platform: "matador",
    server_id: "matador-server-id",
    resource_type: "server",
    resource_id: "matador-server-id"
  }),
  translate: async event => ({
    payload: { server: event.payload.server },
    warnings: []
  }),
  deliver: async context => {
    // Replace with the host application's real Matador adapter call.
    console.log("Would deliver", context.event.event_type, "to", context.target.server_id);
    return { accepted: true };
  }
});

const event = serverLifecycleEvent("discord", "server.updated", {
  id: "discord-server-id",
  name: "Example community"
});

console.log(await bridge.handle(event));
console.log(bridge.diagnostics());

// Supply bitfields already resolved by the platform SDK's permission resolver.
const permissions = evaluatePermissions("matador", "3", "1");
console.log("Required permissions available:", permissions.allowed);
