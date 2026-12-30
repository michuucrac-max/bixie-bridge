import { createEnvelope } from "../core/envelope.js";

export function matadorRoleEvent(eventType, role, serverId, payload = {}) {
  return createEnvelope({
    event_type: eventType,
    source: {
      platform: "matador",
      server_id: String(serverId),
      resource_type: "role",
      resource_id: String(role.id)
    },
    payload: { ...payload, role_id: String(role.id) }
  });
}

export function matadorChannelEvent(eventType, channel, serverId, payload = {}) {
  return createEnvelope({
    event_type: eventType,
    source: {
      platform: "matador",
      server_id: String(serverId),
      resource_type: "channel",
      resource_id: String(channel.id)
    },
    payload: { ...payload, channel_id: String(channel.id) }
  });
}

export function matadorMessageEvent(eventType, message, serverId, payload = {}) {
  return createEnvelope({
    event_type: eventType,
    source: {
      platform: "matador",
      server_id: String(serverId),
      resource_type: "message",
      resource_id: String(message.id)
    },
    payload: { ...payload, message_id: String(message.id) }
  });
}
