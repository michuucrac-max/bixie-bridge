const OPTION_TYPES = Object.freeze({
  String: 3,
  Integer: 4,
  Boolean: 5,
  User: 6,
  Channel: 7,
  Role: 8,
  Mentionable: 9,
  Number: 10,
  Attachment: 11
});

export const ApplicationCommandOptionType = OPTION_TYPES;
export const ApplicationCommandType = Object.freeze({
  ChatInput: 1,
  User: 2,
  Message: 3
});

class CommandOptionBuilder {
  constructor(type) {
    this.data = { type };
  }
  setName(value) { this.data.name = String(value); return this; }
  setDescription(value) { this.data.description = String(value); return this; }
  setRequired(value = true) { this.data.required = Boolean(value); return this; }
  setAutocomplete(value = true) { this.data.autocomplete = Boolean(value); return this; }
  addChoices(...choices) {
    this.data.choices = [...(this.data.choices || []), ...choices.flat().map(choice => ({ ...choice }))];
    return this;
  }
  setMinLength(value) { this.data.min_length = Number(value); return this; }
  setMaxLength(value) { this.data.max_length = Number(value); return this; }
  setMinValue(value) { this.data.min_value = Number(value); return this; }
  setMaxValue(value) { this.data.max_value = Number(value); return this; }
  addChannelTypes(...types) { this.data.channel_types = [...(this.data.channel_types || []), ...types.flat()]; return this; }
  toJSON() { return structuredClone(this.data); }
}

function addOption(target, type, configure) {
  const option = new CommandOptionBuilder(type);
  const returned = typeof configure === "function" ? configure(option) : option;
  if (!returned || typeof returned.toJSON !== "function") {
    throw new TypeError("An option callback must return a compatible command option builder.");
  }
  target.data.options.push(returned.toJSON());
  return target;
}

export class SlashCommandBuilder {
  constructor(data = {}) {
    this.data = { type: ApplicationCommandType.ChatInput, options: [], ...data };
    if (!Array.isArray(this.data.options)) this.data.options = [];
  }
  setName(value) { this.data.name = String(value); return this; }
  setDescription(value) { this.data.description = String(value); return this; }
  setDMPermission(value) { this.data.dm_permission = Boolean(value); return this; }
  setDefaultMemberPermissions(value) {
    this.data.default_member_permissions = value?.bitfield?.toString?.() ?? String(value);
    return this;
  }
  addStringOption(callback) { return addOption(this, OPTION_TYPES.String, callback); }
  addIntegerOption(callback) { return addOption(this, OPTION_TYPES.Integer, callback); }
  addNumberOption(callback) { return addOption(this, OPTION_TYPES.Number, callback); }
  addBooleanOption(callback) { return addOption(this, OPTION_TYPES.Boolean, callback); }
  addUserOption(callback) { return addOption(this, OPTION_TYPES.User, callback); }
  addChannelOption(callback) { return addOption(this, OPTION_TYPES.Channel, callback); }
  addRoleOption(callback) { return addOption(this, OPTION_TYPES.Role, callback); }
  addMentionableOption(callback) { return addOption(this, OPTION_TYPES.Mentionable, callback); }
  addAttachmentOption(callback) { return addOption(this, OPTION_TYPES.Attachment, callback); }
  toJSON() { return structuredClone(this.data); }
}

class ContextMenuCommandBuilder {
  constructor(type) {
    this.data = { type };
  }
  setName(value) { this.data.name = String(value); return this; }
  setDMPermission(value) { this.data.dm_permission = Boolean(value); return this; }
  setDefaultMemberPermissions(value) {
    this.data.default_member_permissions = value?.bitfield?.toString?.() ?? String(value);
    return this;
  }
  toJSON() { return structuredClone(this.data); }
}

export class UserContextMenuCommandBuilder extends ContextMenuCommandBuilder {
  constructor(data = {}) { super(ApplicationCommandType.User); Object.assign(this.data, data); }
}

export class MessageContextMenuCommandBuilder extends ContextMenuCommandBuilder {
  constructor(data = {}) { super(ApplicationCommandType.Message); Object.assign(this.data, data); }
}
