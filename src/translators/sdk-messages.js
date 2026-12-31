import { discordMessageToMatadorCards } from "./messages.js";

function valuesOf(value) {
  if (Array.isArray(value)) return value;
  if (value instanceof Map) return [...value.values()];
  if (value && typeof value === "object") return Object.values(value);
  return [];
}

function normalizeAttachment(item = {}) {
  return {
    id: item.id == null ? undefined : String(item.id),
    filename: String(item.filename ?? item.name ?? "attachment"),
    url: item.url ?? item.proxy_url ?? item.download_url,
    contentType: item.contentType ?? item.content_type ?? item.mimeType ?? item.mime_type,
    size: Number.isSafeInteger(item.size) ? item.size : undefined,
    sha256: item.sha256
  };
}

function normalizeEmbeds(value) {
  return valuesOf(value).map(embed => ({
    title: embed.title,
    description: embed.description,
    color: embed.color ?? embed.colour,
    url: embed.url,
    timestamp: embed.timestamp,
    author: embed.author ? {
      name: embed.author.name,
      url: embed.author.url,
      icon_url: embed.author.icon_url ?? embed.author.iconUrl
    } : undefined,
    footer: embed.footer ? {
      text: embed.footer.text,
      icon_url: embed.footer.icon_url ?? embed.footer.iconUrl
    } : undefined,
    image: embed.image ? { url: embed.image.url } : undefined,
    thumbnail: embed.thumbnail ? { url: embed.thumbnail.url } : undefined,
    fields: valuesOf(embed.fields).map(field => ({ name: field.name, value: field.value }))
  }));
}

function normalizeMessage(message, { channelId, guildId, author, attachments, createdAt } = {}) {
  if (!message || typeof message !== "object") throw new TypeError("A source SDK message object is required.");
  const sourceAuthor = author ?? message.author ?? message.member?.user ?? {};
  const id = message.id ?? message.messageId;
  if (id == null) throw new TypeError("The source SDK message has no ID.");
  const normalizedAttachments = valuesOf(attachments ?? message.attachments).map(normalizeAttachment);
  return {
    id: String(id),
    channelId: String(channelId ?? message.channel?.id ?? message.channelId ?? message.channelID ?? ""),
    guildId: String(guildId ?? message.guildId ?? message.guildID ?? message.guild_id ?? ""),
    content: String(message.content ?? message.text ?? ""),
    author: {
      id: String(sourceAuthor.id ?? sourceAuthor.userId ?? ""),
      username: String(sourceAuthor.username ?? sourceAuthor.globalName ?? sourceAuthor.global_name ?? sourceAuthor.name ?? "Unknown user")
    },
    embeds: normalizeEmbeds(message.embeds),
    attachments: normalizedAttachments,
    createdAt: createdAt ?? (message.timestamp ? new Date(message.timestamp) : undefined)
  };
}

/** Convert an Eris Message model into the Bridge's canonical message/card shape. */
export function erisMessageToMatadorCards(message) {
  const normalized = normalizeMessage(message, {
    channelId: message?.channel?.id ?? message?.channelID,
    guildId: message?.guildID ?? message?.guildId,
    author: message?.author,
    attachments: message?.attachments,
    createdAt: message?.timestamp ? new Date(message.timestamp) : undefined
  });
  return discordMessageToMatadorCards(normalized);
}

/** Convert a Discordeno message model into the Bridge's canonical message/card shape. */
export function discordenoMessageToMatadorCards(message) {
  const normalized = normalizeMessage(message, {
    channelId: message?.channelId,
    guildId: message?.guildId,
    author: message?.author,
    attachments: message?.attachments,
    createdAt: message?.timestamp ? new Date(message.timestamp) : undefined
  });
  return discordMessageToMatadorCards(normalized);
}
