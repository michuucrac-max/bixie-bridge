import { colourToDiscordInteger, colourToHex } from "./roles.js";

function asText(value, maxLength = 4000) {
  return String(value ?? "").slice(0, maxLength);
}

function mapAttachments(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).map(item => {
    const attachment = item && typeof item === "object" ? item : {};
    const descriptor = {
      ...(attachment.id !== undefined ? { id: String(attachment.id) } : {}),
      filename: asText(attachment.name ?? attachment.filename ?? "attachment", 255),
      content_type: asText(attachment.contentType ?? attachment.content_type ?? attachment.mime_type ?? "application/octet-stream", 255).toLowerCase()
    };
    if (Number.isSafeInteger(attachment.size) && attachment.size >= 0) descriptor.size = attachment.size;
    const url = attachment.url ?? attachment.download_url;
    if (typeof url === "string") descriptor.url = url;
    if (typeof attachment.sha256 === "string") descriptor.sha256 = attachment.sha256.toLowerCase();
    return descriptor;
  });
}

function discordEmbedToMatadorCard(embed, index) {
  const warnings = [];
  const fields = Array.isArray(embed.fields) ? embed.fields.slice(0, 25).map(field => ({
    name: asText(field.name || "Field", 256),
    value: asText(field.value || " ", 1000)
  })) : [];
  if ((embed.fields?.length || 0) > 25) warnings.push("embed_fields_truncated");
  if (embed.image?.url || embed.thumbnail?.url || embed.video || embed.author?.icon_url || embed.footer?.icon_url) {
    warnings.push("discord_embed_media_not_supported_in_matador_card");
  }
  if (embed.url || embed.author?.url || embed.footer?.text || embed.timestamp) {
    warnings.push("discord_embed_metadata_not_supported_in_matador_card");
  }

  const title = asText(embed.title || ("Discord embed " + (index + 1)), 256);
  const text = asText(embed.description || "", 4000);
  const colour = colourToHex(embed.color ?? embed.colour);
  const card = { title };
  if (text) card.text = text;
  if (colour) card.color = colour;
  if (fields.length) card.fields = fields;
  return { card, warnings };
}

export function discordMessageToMatadorCards(message) {
  if (!message || typeof message !== "object") throw new TypeError("A Discord message object is required.");
  const cards = [];
  const warnings = [];
  const content = asText(message.content, 4000);

  if (content.trim()) {
    cards.push({
      title: asText(message.author?.username || message.member?.displayName || "Discord message", 256),
      text: content
    });
  }

  const embeds = Array.isArray(message.embeds) ? message.embeds.slice(0, 10) : [];
  for (let index = 0; index < embeds.length; index += 1) {
    const result = discordEmbedToMatadorCard(embeds[index] || {}, index);
    cards.push(result.card);
    warnings.push(...result.warnings);
  }
  if ((message.embeds?.length || 0) > 10) warnings.push("message_embeds_truncated");
  const attachments = mapAttachments(message.attachments);
  if ((message.attachments?.length || 0) > 10) warnings.push("message_attachments_truncated");
  if (message.stickers?.size || message.stickers?.length) warnings.push("discord_stickers_not_copied");
  if (!cards.length) warnings.push("empty_or_non_text_message");

  let createdAt = "";
  if (message.createdAt instanceof Date) {
    createdAt = message.createdAt.toISOString();
  } else if (message.createdTimestamp) {
    createdAt = new Date(message.createdTimestamp).toISOString();
  }

  return {
    cards,
    ...(attachments.length ? { attachments } : {}),
    metadata: {
      source_id: String(message.id ?? ""),
      source_channel_id: String(message.channelId ?? message.channel_id ?? ""),
      source_author_id: String(message.author?.id ?? ""),
      source_created_at: createdAt,
      warnings: [...new Set(warnings)]
    }
  };
}

function matadorCardToDiscordEmbed(card) {
  const embed = {};
  const title = asText(card.title, 256);
  const description = asText(card.text ?? card.description, 4096);
  if (title) embed.title = title;
  if (description) embed.description = description;
  const color = colourToDiscordInteger(card.color ?? card.colour);
  if (color) embed.color = color;
  if (Array.isArray(card.fields)) {
    embed.fields = card.fields.slice(0, 25).map(field => ({
      name: asText(field.name || "Field", 256),
      value: asText(field.value || " ", 1024),
      inline: false
    }));
  }
  return embed;
}

export function matadorMessageToDiscordPayload(message) {
  if (!message || typeof message !== "object") throw new TypeError("A Matador message object is required.");
  const cards = Array.isArray(message.cards) ? message.cards.slice(0, 10) : [];
  const embeds = cards.map(matadorCardToDiscordEmbed).filter(embed => Object.keys(embed).length);
  const content = asText(message.content ?? message.text ?? "", 2000);
  const warnings = [];
  if ((message.cards?.length || 0) > 10) warnings.push("matador_cards_truncated");
  const attachments = mapAttachments(message.attachments);
  if (message.components?.length) warnings.push("matador_components_not_mapped");
  if (!content && !embeds.length) warnings.push("empty_or_non_text_message");

  return {
    payload: {
      ...(content ? { content } : {}),
      ...(embeds.length ? { embeds } : {})
    },
    ...(attachments.length ? { attachments } : {}),
    metadata: {
      source_id: String(message.id ?? ""),
      source_channel_id: String(message.channel_id ?? message.channelId ?? ""),
      source_author_id: String(message.author_id ?? message.author?.id ?? ""),
      warnings
    }
  };
}
