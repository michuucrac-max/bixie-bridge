import { normalizePayload } from "./entities.js";

function findOption(options, name) {
  if (Array.isArray(options)) {
    for (const option of options) {
      if (option?.name === name) return option;
      const nested = findOption(option?.options, name);
      if (nested !== undefined) return nested;
    }
    return undefined;
  }
  if (options && typeof options === "object" && Object.prototype.hasOwnProperty.call(options, name)) {
    const value = options[name];
    return value && typeof value === "object" && !Array.isArray(value)
      ? { name, ...value }
      : { name, value };
  }
  return undefined;
}

function optionValue(option) {
  if (option === null || option === undefined) return null;
  if (typeof option !== "object") return option;
  if (Object.prototype.hasOwnProperty.call(option, "value")) return option.value;
  return option.user ?? option.member ?? option.role ?? option.channel ?? null;
}

export class BridgeInteraction {
  constructor(client, data = {}) {
    this.client = client;
    Object.assign(this, data);
    this.id = String(data.id ?? data.interaction_id ?? "");
    this.token = data.token ?? null;
    this.type = data.type ?? data.interaction_type ?? data.kind ?? "command";
    this.kind = data.kind ?? null;
    this.commandName = data.commandName ?? data.command_name ?? data.name ?? null;
    this.customId = data.customId ?? data.custom_id ?? data.name ?? null;
    this.channelId = String(data.channelId ?? data.channel_id ?? "");
    this.guildId = data.guildId ?? data.guild_id ?? data.server_id ?? null;
    this.user = data.user ?? data.author ?? null;
    this.member = data.member ?? null;
    this.values = Array.isArray(data.values) ? [...data.values] : [];
    this.deferred = false;
    this.replied = false;
    const rawOptions = data.options?.data ?? data.options ?? [];
    this.options = {
      data: rawOptions,
      get: (name) => findOption(rawOptions, name) ?? null,
      getString: (name, required = false) => this._getTypedOption(name, "string", required),
      getInteger: (name, required = false) => this._getTypedOption(name, "integer", required),
      getNumber: (name, required = false) => this._getTypedOption(name, "number", required),
      getBoolean: (name, required = false) => this._getTypedOption(name, "boolean", required),
      getUser: (name, required = false) => this._getTypedOption(name, "user", required),
      getMember: (name, required = false) => this._getTypedOption(name, "member", required),
      getRole: (name, required = false) => this._getTypedOption(name, "role", required),
      getChannel: (name, required = false) => this._getTypedOption(name, "channel", required),
      getSubcommand: (required = true) => this._getSubcommand(required),
      getSubcommandGroup: (required = false) => this._getSubcommandGroup(required)
    };
  }

  _getTypedOption(name, expected, required) {
    const option = findOption(this.options.data, name);
    if (option === undefined) {
      if (required) throw new TypeError("Required interaction option is missing: " + name);
      return null;
    }
    const value = optionValue(option);
    if (value === null || value === undefined) {
      if (required) throw new TypeError("Required interaction option is empty: " + name);
      return null;
    }
    if (expected === "integer" && !Number.isInteger(value)) {
      throw new TypeError("Interaction option is not an integer: " + name);
    }
    if (expected === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
      throw new TypeError("Interaction option is not a number: " + name);
    }
    if (expected === "boolean" && typeof value !== "boolean") {
      throw new TypeError("Interaction option is not a boolean: " + name);
    }
    if (expected === "string" && typeof value !== "string") {
      throw new TypeError("Interaction option is not a string: " + name);
    }
    return value;
  }

  _getSubcommand(required) {
    const options = Array.isArray(this.options.data) ? this.options.data : [];
    const option = options.find(item => item?.type === "subcommand" || item?.type === 1);
    if (!option && required) throw new TypeError("This interaction has no subcommand.");
    return option?.name ?? null;
  }

  _getSubcommandGroup(required) {
    const options = Array.isArray(this.options.data) ? this.options.data : [];
    const option = options.find(item => item?.type === "subcommand_group" || item?.type === 2);
    if (!option && required) throw new TypeError("This interaction has no subcommand group.");
    return option?.name ?? null;
  }

  isChatInputCommand() {
    return ["command", "chat_input", "application_command", 2].includes(this.type);
  }

  isButton() {
    return this.type === "button" || this.componentType === "button" || this.component_type === 2;
  }

  isStringSelectMenu() {
    return this.type === "menu" || this.componentType === "string_select" || this.component_type === 3;
  }

  isModalSubmit() {
    return this.type === "form" || this.type === "modal_submit" || this.type === 5;
  }

  isAutocomplete() {
    return this.type === "suggest" || this.type === "autocomplete" || this.type === 4;
  }

  async reply(payload) {
    const result = await this.client._request("interactions.reply", {
      interactionId: this.id,
      interactionToken: this.token,
      channelId: this.channelId,
      payload: normalizePayload(payload)
    });
    this.replied = true;
    return result;
  }

  async deferReply(options = {}) {
    const result = await this.client._request("interactions.defer", {
      interactionId: this.id,
      interactionToken: this.token,
      channelId: this.channelId,
      options: normalizePayload(options)
    });
    this.deferred = true;
    return result;
  }

  async editReply(payload) {
    const result = await this.client._request("interactions.edit_reply", {
      interactionId: this.id,
      interactionToken: this.token,
      channelId: this.channelId,
      payload: normalizePayload(payload)
    });
    this.replied = true;
    return result;
  }

  async followUp(payload) {
    return this.client._request("interactions.follow_up", {
      interactionId: this.id,
      interactionToken: this.token,
      channelId: this.channelId,
      payload: normalizePayload(payload)
    });
  }

  async deleteReply() {
    return this.client._request("interactions.delete_reply", {
      interactionId: this.id,
      interactionToken: this.token,
      channelId: this.channelId
    });
  }
}
