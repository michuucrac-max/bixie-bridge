import { createEnvelope } from "../core/envelope.js";

function idOf(value, field) {
  const id = value?.id ?? value;
  if (id == null || String(id).trim() === "") throw new TypeError("Eris " + field + " ID is required.");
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

/** Normalize Eris message events into protocol v1 Bridge envelopes. */
export function erisMessageEvent(eventType, message, guildId, payload = {}) {
  return eventEnvelope(eventType, "message", message, guildId ?? message?.guildID, {
    ...payload,
    message: {
      id: String(message?.id ?? ""),
      channel_id: String(message?.channel?.id ?? message?.channelID ?? ""),
      content: String(message?.content ?? ""),
      author: { id: String(message?.author?.id ?? ""), username: String(message?.author?.username ?? "") },
      attachments: Array.isArray(message?.attachments) ? message.attachments : [],
      embeds: Array.isArray(message?.embeds) ? message.embeds : []
    }
  });
}

export function erisChannelEvent(eventType, channel, guildId, payload = {}) {
  return eventEnvelope(eventType, "channel", channel, guildId ?? channel?.guild?.id ?? channel?.guildID, payload);
}

export function erisRoleEvent(eventType, role, guildId, payload = {}) {
  return eventEnvelope(eventType, "role", role, guildId ?? role?.guild?.id ?? role?.guildID, payload);
}
