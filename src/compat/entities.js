function normalizePayload(value) {
  if (value && typeof value.toJSON === "function") return value.toJSON();
  if (Array.isArray(value)) return value.map(normalizePayload);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizePayload(item)]));
}

export class BridgeChannel {
  constructor(client, data = {}) {
    this.client = client;
    Object.assign(this, data);
    this.id = String(data.id ?? data.channel_id ?? "");
    this.name = data.name ?? null;
    this.type = data.type ?? data.kind ?? null;
    this.guildId = data.guildId ?? data.server_id ?? data.guild_id ?? null;
  }

  async send(payload) {
    return this.client._request("messages.create", {
      channelId: this.id,
      payload: normalizePayload(payload)
    });
  }

  async fetch() {
    const data = await this.client._request("channels.fetch", { channelId: this.id });
    return new BridgeChannel(this.client, data || {});
  }

  async setName(name, reason) {
    const data = await this.client._request("channels.update", {
      channelId: this.id,
      name: String(name),
      reason
    });
    Object.assign(this, data || {}, { name: String(name) });
    return this;
  }

  async delete(reason) {
    return this.client._request("channels.delete", { channelId: this.id, reason });
  }
}

export class BridgeMessage {
  constructor(client, data = {}) {
    this.client = client;
    Object.assign(this, data);
    this.id = String(data.id ?? data.message_id ?? "");
    this.channelId = String(data.channelId ?? data.channel_id ?? data.channel?.id ?? "");
    this.guildId = data.guildId ?? data.guild_id ?? data.server_id ?? null;
    this.content = String(data.content ?? data.text ?? "");
    this.author = data.author || null;
    this.channel = data.channel instanceof BridgeChannel
      ? data.channel
      : new BridgeChannel(client, data.channel || { id: this.channelId, guildId: this.guildId });
  }

  async reply(payload) {
    return this.channel.send(payload);
  }

  async edit(payload) {
    return this.client._request("messages.edit", {
      channelId: this.channelId,
      messageId: this.id,
      payload: normalizePayload(payload)
    });
  }

  async delete(reason) {
    return this.client._request("messages.delete", {
      channelId: this.channelId,
      messageId: this.id,
      reason
    });
  }
}

export class BridgeGuild {
  constructor(client, data = {}) {
    this.client = client;
    Object.assign(this, data);
    this.id = String(data.id ?? data.server_id ?? "");
    this.name = data.name ?? null;
    this.channels = {
      create: options => client._request("channels.create", {
        guildId: this.id,
        options: normalizePayload(options)
      }),
      fetch: id => client.fetchChannel(id)
    };
    this.roles = {
      create: options => client._request("roles.create", {
        guildId: this.id,
        options: normalizePayload(options)
      })
    };
  }

  async fetch() {
    const data = await this.client._request("guilds.fetch", { guildId: this.id });
    return new BridgeGuild(this.client, data || {});
  }
}

export { normalizePayload };
