export {
  BRIDGE_SPEC, BRIDGE_VERSION, EVENT_TYPES,
  BridgeValidationError, createEnvelope, validateEnvelope
} from "./core/envelope.js";

export { EventDeduplicator } from "./core/deduplicator.js";
export { BridgeAdapter } from "./adapters/router.js";
export { IdentityMap } from "./core/identity-map.js";
export { CallbackDriver, BridgeDriverError } from "./compat/driver.js";
export { MatadorDriver } from "./drivers/matador.js";
export { analyzeProject, formatAnalysisReport } from "./migrator/analyzer.js";
export { FRAMEWORK_CATALOG, detectFrameworks } from "./migrator/frameworks.js";
export { applyDiscordToMatadorMigration } from "./migrator/apply.js";
export * as DiscordCompat from "./compat/discord.js";

export {
  getPermissionMappings,
  translateDiscordPermissions,
  translateMatadorPermissions
} from "./translators/permissions.js";

export {
  colourToDiscordInteger, colourToHex,
  discordRoleToMatador, matadorRoleToDiscord
} from "./translators/roles.js";

export {
  discordChannelTypeToMatadorKind,
  matadorChannelKindToDiscordType,
  discordChannelToMatador,
  matadorChannelToDiscord
} from "./translators/channels.js";

export {
  discordMessageToMatadorCards,
  matadorMessageToDiscordPayload
} from "./translators/messages.js";

export {
  discordRoleEvent,
  discordChannelEvent,
  discordMessageEvent
} from "./adapters/discord.js";

export {
  matadorRoleEvent,
  matadorChannelEvent,
  matadorMessageEvent
} from "./adapters/matador.js";

export * as DiscordAdapter from "./adapters/discord.js";
export * as MatadorAdapter from "./adapters/matador.js";

export * from "./compat/discord.js";

export { default } from "./compat/discord.js";
