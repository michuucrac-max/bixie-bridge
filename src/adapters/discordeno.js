import { createEnvelope } from "../core/envelope.js";

function idOf(value, field) {
  const id = value?.id ?? value;
  if (id == null || String(id).trim() === "") throw new TypeError("Discordeno " + field + " ID is required.");
  return String(id);
}

function eventEnvelope(eventType, resourceType, resource, serverId, payload, resourceId) {
  return createEnvelope({
    event_type: eventType,
    source: {
      platform: "discord",
      server_id: idOf(serverId, "guild"),
      resource_type: resourceType,
      resource_id: idOf(resourceId ?? resource, resourceType)
    },
    payload: { ...(payload || {}), [resourceType + "_id"]: idOf(resourceId ?? resource, resourceType) }
  });
}

/** Normalize Discordeno message events into protocol v1 Bridge envelopes. */
export function discordenoMessageEvent(eventType, message, guildId, payload = {}) {
  return eventEnvelope(eventType, "message", message, guildId ?? message?.guildId, {
    ...payload,
    message: {
      id: String(message?.id ?? ""),
      channel_id: String(message?.channelId ?? ""),
      content: String(message?.content ?? ""),
      author: { id: String(message?.author?.id ?? ""), username: String(message?.author?.username ?? message?.author?.globalName ?? "") },
      attachments: message?.attachments ?? [],
      embeds: message?.embeds ?? []
    }
  });
}

export function discordenoChannelEvent(eventType, channel, guildId, payload = {}) {
  return eventEnvelope(eventType, "channel", channel, guildId ?? channel?.guildId, payload);
}

export function discordenoRoleEvent(eventType, role, guildId, payload = {}) {
  return eventEnvelope(eventType, "role", role, guildId ?? role?.guildId, payload);
}
