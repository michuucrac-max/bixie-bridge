// credits to nachikiu and ellie — public contributor attribution; no runtime gate.
import { EventEmitter } from "node:events";
import { Collection } from "./collection.js";
import { BridgeChannel, BridgeGuild, BridgeMessage, normalizePayload } from "./entities.js";
import { BridgeInteraction } from "./interaction.js";
import { MatadorDriver } from "../drivers/matador.js";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  MessageContextMenuCommandBuilder,
  SlashCommandBuilder,
  UserContextMenuCommandBuilder
} from "./builders.js";

export { Collection } from "./collection.js";
import { BridgeDriverError, CallbackDriver } from "./driver.js";
export { BridgeDriverError, CallbackDriver };
export { BridgeInteraction } from "./interaction.js";
export {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  MessageContextMenuCommandBuilder,
  SlashCommandBuilder,
  UserContextMenuCommandBuilder
} from "./builders.js";

export const Events = Object.freeze({
  ClientReady: "clientReady",
  Ready: "ready",
  MessageCreate: "messageCreate",
  MessageUpdate: "messageUpdate",
  MessageDelete: "messageDelete",
  ChannelCreate: "channelCreate",
  ChannelUpdate: "channelUpdate",
  ChannelDelete: "channelDelete",
  RoleCreate: "roleCreate",
  RoleUpdate: "roleUpdate",
  RoleDelete: "roleDelete",
  GuildMemberAdd: "guildMemberAdd",
  GuildMemberUpdate: "guildMemberUpdate",
  GuildMemberRemove: "guildMemberRemove",
  MessageReactionAdd: "messageReactionAdd",
  MessageReactionRemove: "messageReactionRemove",
  GuildCreate: "guildCreate",
  GuildUpdate: "guildUpdate",
  GuildDelete: "guildDelete",
  InteractionCreate: "interactionCreate",
  Error: "error",
  Disconnect: "disconnect",
  Reconnecting: "reconnecting",
  Reconnected: "reconnected",
  Log: "log"
});

export const GatewayIntentBits = Object.freeze({
  Guilds: 1 << 0,
  GuildMembers: 1 << 1,
  GuildModeration: 1 << 2,
  GuildExpressions: 1 << 3,
  GuildIntegrations: 1 << 4,
  GuildWebhooks: 1 << 5,
  GuildInvites: 1 << 6,
  GuildVoiceStates: 1 << 7,
  GuildPresences: 1 << 8,
  GuildMessages: 1 << 9,
  GuildMessageReactions: 1 << 10,
  GuildMessageTyping: 1 << 11,
  DirectMessages: 1 << 12,
  DirectMessageReactions: 1 << 13,
  DirectMessageTyping: 1 << 14,
  MessageContent: 1 << 15,
  GuildScheduledEvents: 1 << 16
});

export const Partials = Object.freeze({
  User: 0,
  Channel: 1,
  GuildMember: 2,
  Message: 3,
  Reaction: 4,
  GuildScheduledEvent: 5,
  ThreadMember: 6
});

function builderData(value) {
  return normalizePayload(value);
}

export class EmbedBuilder {
  constructor(data = {}) { this.data = { ...data }; }
  setTitle(value) { this.data.title = String(value); return this; }
  setDescription(value) { this.data.description = String(value); return this; }
  setColor(value) { this.data.color = value; return this; }
  setURL(value) { this.data.url = String(value); return this; }
  setTimestamp(value = new Date()) { this.data.timestamp = new Date(value).toISOString(); return this; }
  setAuthor(value) { this.data.author = { ...value }; return this; }
  setFooter(value) { this.data.footer = { ...value }; return this; }
  setImage(url) { this.data.image = { url: String(url) }; return this; }
  setThumbnail(url) { this.data.thumbnail = { url: String(url) }; return this; }
  addFields(...fields) {
    const values = fields.flat().map(field => ({ ...field }));
    this.data.fields = [...(this.data.fields || []), ...values];
    return this;
  }
  setFields(...fields) { this.data.fields = fields.flat().map(field => ({ ...field })); return this; }
  toJSON() { return structuredClone(this.data); }
}

export class ButtonBuilder {
  constructor(data = {}) { this.data = { ...data }; }
  setCustomId(value) { this.data.custom_id = String(value); return this; }
  setLabel(value) { this.data.label = String(value); return this; }
  setStyle(value) { this.data.style = value; return this; }
  setDisabled(value = true) { this.data.disabled = Boolean(value); return this; }
  setURL(value) { this.data.url = String(value); return this; }
  setEmoji(value) { this.data.emoji = builderData(value); return this; }
  toJSON() { return structuredClone(this.data); }
}

export class ActionRowBuilder {
  constructor(data = {}) { this.data = { ...data, components: [...(data.components || [])] }; }
  addComponents(...components) {
    this.data.components.push(...components.flat().map(builderData));
    return this;
  }
  setComponents(...components) {
    this.data.components = components.flat().map(builderData);
    return this;
  }
  toJSON() { return structuredClone(this.data); }
}

/** Discord.js-shaped facade over an explicitly supplied destination driver. */
export class Client extends EventEmitter {
  constructor(options = {}) {
    super();
    let driver = options.driver;
    const target = String(process.env.BIXIE_BRIDGE_TARGET || "").trim().toLowerCase();
    if (!driver && target === "matador") {
      driver = new MatadorDriver({
        testServerId: process.env.MATADOR_TEST_SERVER_ID || null,
        testServerIds: (process.env.MATADOR_TEST_SERVER_IDS || "").split(",").map(value => value.trim()).filter(Boolean),
        allowGlobalCommands: process.env.BIXIE_BRIDGE_ALLOW_GLOBAL_COMMANDS === "true"
      });
    }
    if (!driver || typeof driver.connect !== "function" || typeof driver.request !== "function") {
      throw new TypeError(
        "Client needs a Bridge driver. Pass options.driver or set BIXIE_BRIDGE_TARGET=matador."
      );
    }
    this.driver = driver;
    this.options = { ...options };
    this.user = null;
    this.readyAt = null;
    this.destroyed = false;
    this.guilds = { cache: new Collection() };
    this.channels = { cache: new Collection() };
    this.users = { cache: new Collection() };
    this.application = { commands: {
      set: (commands, options = {}) => this._request("commands.sync", {
        commands: normalizePayload(commands),
        ...(options.guildIds ? { serverIds: normalizePayload(options.guildIds) } : {}),
        ...(options.serverIds ? { serverIds: normalizePayload(options.serverIds) } : {}),
        ...(options.guildId ? { serverId: String(options.guildId) } : {}),
        ...(options.serverId ? { serverId: String(options.serverId) } : {})
      }),
      fetch: () => this._request("commands.fetch", {})
    } };
  }

  isReady() { return Boolean(this.readyAt) && !this.destroyed; }

  async login(token) {
    const credential = String(token || "").trim();
    if (!credential) throw new TypeError("A platform token must be supplied to Client.login().");
    this.destroyed = false;
    const result = await this.driver.connect({
      token: credential,
      intents: this.options.intents || [],
      partials: this.options.partials || [],
      emit: (eventName, ...args) => this._receive(eventName, ...args)
    });
    if (result?.user) this.user = result.user;
    if (Array.isArray(result?.guilds)) for (const guild of result.guilds) this._cacheGuild(guild);
    if (Array.isArray(result?.channels)) for (const channel of result.channels) this._cacheChannel(channel);
    if (result?.ready === true && !this.readyAt) {
      this.readyAt = new Date();
      this.emit(Events.ClientReady, this);
      this.emit(Events.Ready, this);
    }
    return this.user?.id ?? null;
  }

  async destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.readyAt = null;
    await this.driver.disconnect?.();
  }

  async _request(operation, payload = {}) {
    if (this.destroyed) throw new Error("The compatibility client has been destroyed.");
    let result;
    try {
      result = await this.driver.request(operation, payload);
    } catch (error) {
      if (this.listenerCount(Events.Error) > 0) this.emit(Events.Error, error);
      throw error;
    }
    if (!result || typeof result !== "object" || Array.isArray(result)) return result;

    if (operation === "messages.create" || operation === "messages.edit") {
      return new BridgeMessage(this, {
        ...result,
        id: result.id ?? payload.messageId,
        channel_id: result.channel_id ?? payload.channelId
      });
    }
    if (["channels.fetch", "channels.create", "channels.update"].includes(operation)) {
      return this._cacheChannel(result);
    }
    if (["guilds.fetch", "guilds.create"].includes(operation)) {
      return this._cacheGuild(result);
    }
    return result;
  }

  _cacheChannel(data) {
    const channel = data instanceof BridgeChannel ? data : new BridgeChannel(this, data);
    if (channel.id) this.channels.cache.set(channel.id, channel);
    return channel;
  }

  _cacheGuild(data) {
    const guild = data instanceof BridgeGuild ? data : new BridgeGuild(this, data);
    if (guild.id) this.guilds.cache.set(guild.id, guild);
    return guild;
  }

  _receive(eventName, ...args) {
    const event = String(eventName);
    if (event === Events.ClientReady || event === Events.Ready) {
      if (!this.readyAt) this.readyAt = new Date();
      if (args[0]?.user) this.user = args[0].user;
      if (Array.isArray(args[0]?.guilds)) {
        for (const guild of args[0].guilds) this._cacheGuild(guild);
      }
      if (Array.isArray(args[0]?.channels)) {
        for (const channel of args[0].channels) this._cacheChannel(channel);
      }
      this.emit(Events.ClientReady, this);
      this.emit(Events.Ready, this);
      return;
    }
    if (event === "disconnect") {
      this.readyAt = null;
      this.emit(Events.Disconnect, args[0] ?? {});
      return;
    }
    if (event === "reconnecting") {
      this.emit(Events.Reconnecting, args[0] ?? {});
      return;
    }
    if (event === "reconnected") {
      if (args[0]?.user) this.user = args[0].user;
      if (Array.isArray(args[0]?.guilds)) {
        this.guilds.cache.clear();
        for (const guild of args[0].guilds) this._cacheGuild(guild);
      }
      if (Array.isArray(args[0]?.channels)) {
        this.channels.cache.clear();
        for (const channel of args[0].channels) this._cacheChannel(channel);
      }
      this.readyAt = new Date();
      this.emit(Events.Reconnected, this);
      return;
    }
    if (event === "log") {
      this.emit(Events.Log, args[0]);
      return;
    }
    if (event === Events.MessageCreate && args[0] && !(args[0] instanceof BridgeMessage)) {
      const message = new BridgeMessage(this, args[0]);
      this._cacheChannel(message.channel);
      this.emit(event, message);
      return;
    }
    if (event === Events.MessageUpdate) {
      let [oldMessage, newMessage] = args;
      if (newMessage === undefined) [oldMessage, newMessage] = [null, oldMessage];
      const before = oldMessage && !(oldMessage instanceof BridgeMessage) ? new BridgeMessage(this, oldMessage) : oldMessage;
      const after = newMessage && !(newMessage instanceof BridgeMessage) ? new BridgeMessage(this, newMessage) : newMessage;
      if (after?.channel) this._cacheChannel(after.channel);
      this.emit(event, before, after);
      return;
    }
    if (event === Events.MessageDelete && args[0] && !(args[0] instanceof BridgeMessage)) {
      this.emit(event, new BridgeMessage(this, args[0]));
      return;
    }
    if (event === Events.InteractionCreate && args[0] && !(args[0] instanceof BridgeInteraction)) {
      this.emit(event, new BridgeInteraction(this, args[0]));
      return;
    }
    if ([Events.ChannelCreate, Events.ChannelUpdate].includes(event) && args[0]) {
      this.emit(event, this._cacheChannel(args[0]));
      return;
    }
    if (event === Events.ChannelDelete && args[0]) {
      const channelId = String(args[0].id ?? args[0].channel_id ?? "");
      if (channelId) this.channels.cache.delete(channelId);
      this.emit(event, args[0]);
      return;
    }
    if ([Events.GuildCreate, Events.GuildUpdate].includes(event) && args[0]) {
      this.emit(event, this._cacheGuild(args[0]));
      return;
    }
    if (event === Events.GuildDelete && args[0]) {
      const guildId = String(args[0].id ?? args[0].server_id ?? "");
      if (guildId) this.guilds.cache.delete(guildId);
      this.emit(event, args[0]);
      return;
    }
    this.emit(event, ...args);
  }

  async fetchChannel(channelId) {
    const id = String(channelId);
    const cached = this.channels.cache.get(id);
    if (cached) return cached;
    return this._cacheChannel(await this._request("channels.fetch", { channelId: id }));
  }

  async sendMessage(channelId, payload) {
    return this._request("messages.create", {
      channelId: String(channelId),
      payload: normalizePayload(payload)
    });
  }

  async createChannel(guildId, options) {
    return this._request("channels.create", {
      guildId: String(guildId),
      options: normalizePayload(options)
    });
  }

  async createRole(guildId, options) {
    return this._request("roles.create", {
      guildId: String(guildId),
      options: normalizePayload(options)
    });
  }
}


export default Object.freeze({
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  Collection,
  EmbedBuilder,
  ButtonBuilder,
  ActionRowBuilder,
  BridgeInteraction,
  BridgeDriverError,
  CallbackDriver,
  ApplicationCommandOptionType,
  ApplicationCommandType,
  SlashCommandBuilder,
  UserContextMenuCommandBuilder,
  MessageContextMenuCommandBuilder
});
