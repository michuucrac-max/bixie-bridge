import { createEnvelope } from "../core/envelope.js";

export function discordRoleEvent(eventType, role, guildId, payload = {}) {
  return createEnvelope({
    event_type: eventType,
    source: {
      platform: "discord",
      server_id: String(guildId),
      resource_type: "role",
      resource_id: String(role.id)
    },
    payload: { ...payload, role_id: String(role.id) }
  });
}

export function discordChannelEvent(eventType, channel, guildId, payload = {}) {
  return createEnvelope({
    event_type: eventType,
    source: {
      platform: "discord",
      server_id: String(guildId),
      resource_type: "channel",
      resource_id: String(channel.id)
    },
    payload: { ...payload, channel_id: String(channel.id) }
  });
}

export function discordMessageEvent(eventType, message, guildId, payload = {}) {
  const serverId = guildId ?? message.guildId;
  return createEnvelope({
    event_type: eventType,
    source: {
      platform: "discord",
      server_id: String(serverId),
      resource_type: "message",
      resource_id: String(message.id)
    },
    payload: { ...payload, message_id: String(message.id) }
  });
}
