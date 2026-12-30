/**
 * Example host adapter for a Discord.js v14+ Bixie process.
 *
 * Bridge does not know the Matador SDK. Implement sendMatadorMessage with
 * the Matador API/transport already owned by your host environment.
 */
import {
  BridgeAdapter,
  discordMessageEvent,
  discordMessageToMatadorCards
} from "bixie-bridge";

function serializeDiscordMessage(message) {
  return {
    id: String(message.id),
    channel_id: String(message.channelId),
    content: String(message.content ?? ""),
    author: {
      id: String(message.author?.id ?? ""),
      username: String(message.author?.username ?? "Discord user")
    },
    member: {
      display_name: String(message.member?.displayName ?? "")
    },
    embeds: (message.embeds ?? []).map(embed =>
      typeof embed.toJSON === "function" ? embed.toJSON() : embed
    ),
    attachments: [...(message.attachments?.values?.() ?? [])].map(item => ({
      id: String(item.id),
      url: String(item.url)
    })),
    stickers: [...(message.stickers?.values?.() ?? [])].map(item => ({
      id: String(item.id),
      name: String(item.name ?? "")
    }))
  };
}

/**
 * @param {object} options
 * @param {import("discord.js").Client} options.discordClient Existing Bixie client.
 * @param {(args: {discordGuildId: string, discordChannelId: string}) => Promise<{serverId: string, channelId: string}|null>} options.resolveMatadorChannel Resolve a mapped Matador destination from Bixie's existing storage.
 * @param {(args: {serverId: string, channelId: string, cards: object[], bridgeEventId: string}) => Promise<object>} options.sendMatadorMessage Use the host's existing Matador transport/API here.
 * @param {(eventId: string) => Promise<boolean>} [options.hasProcessed]
 * @param {(eventId: string, context: object) => Promise<void>} [options.recordProcessed]
 * @param {{warn?: Function, error?: Function}} [options.logger]
 * @returns {() => void} Detach the message handler.
 */
export function attachBixieDiscordToMatador({
  discordClient,
  resolveMatadorChannel,
  sendMatadorMessage,
  hasProcessed = async () => false,
  recordProcessed = async () => {},
  logger = console
}) {
  if (!discordClient || typeof discordClient.on !== "function") {
    throw new TypeError("An existing Discord.js client is required.");
  }
  if (typeof resolveMatadorChannel !== "function" || typeof sendMatadorMessage !== "function") {
    throw new TypeError("resolveMatadorChannel and sendMatadorMessage callbacks are required.");
  }

  const adapter = new BridgeAdapter({
    sourcePlatform: "discord",
    targetPlatform: "matador",
    resolveTarget: async (source, event) => {
      const channelId = event.payload.message.channel_id;
      const link = await resolveMatadorChannel({
        discordGuildId: source.server_id,
        discordChannelId: channelId
      });
      return link ? {
        platform: "matador",
        server_id: String(link.serverId),
        resource_type: "channel",
        resource_id: String(link.channelId)
      } : null;
    },
    translate: event => discordMessageToMatadorCards(event.payload.message),
    deliver: ({ event, target, translation }) => sendMatadorMessage({
      serverId: target.server_id,
      channelId: target.resource_id,
      cards: translation.cards,
      bridgeEventId: event.event_id
    }),
    shouldIgnore: event => Boolean(event.payload.bridge_origin),
    hasProcessed,
    recordProcessed,
    onWarnings: (warnings, context) => logger.warn?.("[Bixie Bridge] Unsupported Discord message fields", {
      warnings, eventId: context.event.event_id
    })
  });

  const onMessageCreate = async message => {
    // Ignore bot/webhook echoes. If your host needs to relay selected bot messages,
    // replace this with an explicit allow-list and the bridge_origin guard above.
    if (!message.guildId || message.author?.bot || message.webhookId) return;

    try {
      const normalized = serializeDiscordMessage(message);
      const event = discordMessageEvent(
        "message.created",
        message,
        message.guildId,
        { message: normalized }
      );
      await adapter.handle(event);
    } catch (error) {
      logger.error?.("[Bixie Bridge] Discord → Matador delivery failed", error);
    }
  };

  discordClient.on("messageCreate", onMessageCreate);
  return () => discordClient.off("messageCreate", onMessageCreate);
}
