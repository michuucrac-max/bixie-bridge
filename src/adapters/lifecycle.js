import { createEnvelope } from "../core/envelope.js";

const PLATFORMS = new Set(["discord", "matador"]);
const SERVER_EVENTS = new Set(["server.created", "server.updated", "server.deleted"]);
const MEMBER_EVENTS = new Set(["member.joined", "member.updated", "member.left", "member.roles.updated"]);
const REACTION_EVENTS = new Set(["reaction.added", "reaction.removed"]);

function resourceEvent(platform, eventType, resourceType, serverId, resourceId, payload) {
  if (!PLATFORMS.has(platform)) throw new TypeError("platform must be discord or matador.");
  return createEnvelope({
    event_type: eventType,
    source: { platform, server_id: String(serverId ?? ""), resource_type: resourceType, resource_id: String(resourceId ?? "") },
    payload: { ...payload, resource_id: String(resourceId ?? "") }
  });
}

export function serverLifecycleEvent(platform, eventType, server, payload = {}) {
  if (!SERVER_EVENTS.has(eventType)) throw new TypeError("Unsupported server lifecycle event.");
  return resourceEvent(platform, eventType, "server", server?.id, server?.id, { ...payload, server });
}
export function memberLifecycleEvent(platform, eventType, member, serverId, payload = {}) {
  if (!MEMBER_EVENTS.has(eventType)) throw new TypeError("Unsupported member lifecycle event.");
  const memberId = member?.user?.id ?? member?.id ?? member?.user_id;
  return resourceEvent(platform, eventType, "member", serverId, memberId, { ...payload, member });
}
export function reactionLifecycleEvent(platform, eventType, reaction, serverId, payload = {}) {
  if (!REACTION_EVENTS.has(eventType)) throw new TypeError("Unsupported reaction lifecycle event.");
  const messageId = reaction?.message_id ?? reaction?.messageId ?? reaction?.message?.id;
  const userId = reaction?.user_id ?? reaction?.userId ?? reaction?.user?.id ?? "";
  const emoji = reaction?.emoji?.name ?? reaction?.emoji?.id ?? reaction?.emoji ?? "";
  const reactionId = reaction?.id ?? [messageId, userId, String(emoji)].filter(Boolean).join(":");
  return resourceEvent(platform, eventType, "reaction", serverId, reactionId, {
    ...payload, message_id: messageId == null ? null : String(messageId),
    user_id: userId == null ? null : String(userId), emoji: String(emoji)
  });
}
