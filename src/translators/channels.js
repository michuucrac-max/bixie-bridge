const DISCORD_TO_MATADOR_KIND = new Map([
  [0, "text"], [2, "voice"], [4, "category"],
  [5, "announcement"], [13, "stage"], [15, "forum"], [16, "forum"]
]);

const MATADOR_TO_DISCORD_TYPE = new Map([
  ["text", 0], ["voice", 2], ["category", 4],
  ["announcement", 5], ["stage", 13], ["forum", 15]
]);

export function discordChannelTypeToMatadorKind(type) {
  const numeric = Number(type);
  return Number.isInteger(numeric) ? DISCORD_TO_MATADOR_KIND.get(numeric) ?? null : null;
}

export function matadorChannelKindToDiscordType(kind) {
  return MATADOR_TO_DISCORD_TYPE.get(String(kind ?? "").trim().toLowerCase()) ?? null;
}

function channelName(value) {
  return (String(value ?? "").trim() || "imported-channel").slice(0, 100);
}

export function discordChannelToMatador(channel, { parentId = null } = {}) {
  if (!channel || typeof channel !== "object") throw new TypeError("A Discord channel object is required.");
  const kind = discordChannelTypeToMatadorKind(channel.type);
  const warnings = [];
  if (!kind) warnings.push("unsupported_channel_type");
  if (channel.topic) warnings.push("channel_topic_not_in_create_payload");
  const overwriteCount = channel.permissionOverwrites?.cache?.size
    ?? channel.permissionOverwrites?.length
    ?? 0;
  if (overwriteCount) warnings.push("permission_overwrites_require_separate_role_identity_mapping");

  return {
    payload: kind ? {
      name: channelName(channel.name),
      kind,
      ...(parentId ? { parent_id: String(parentId) } : {})
    } : null,
    metadata: {
      source_id: String(channel.id ?? ""),
      source_parent_id: channel.parentId ? String(channel.parentId) : null,
      source_position: Number(channel.position) || 0,
      source_type: Number(channel.type),
      warnings
    }
  };
}

export function matadorChannelToDiscord(channel, { parentId = null } = {}) {
  if (!channel || typeof channel !== "object") throw new TypeError("A Matador channel object is required.");
  const type = matadorChannelKindToDiscordType(channel.kind ?? channel.type);
  const warnings = [];
  if (type === null) warnings.push("unsupported_channel_kind");
  if (channel.topic) warnings.push("channel_topic_not_mapped");

  return {
    payload: type === null ? null : {
      name: channelName(channel.name),
      type,
      ...(parentId ? { parent: String(parentId) } : {})
    },
    metadata: {
      source_id: String(channel.id ?? ""),
      source_parent_id: channel.parent_id ? String(channel.parent_id) : null,
      source_position: Number(channel.position) || 0,
      source_kind: String(channel.kind ?? channel.type ?? ""),
      warnings
    }
  };
}
