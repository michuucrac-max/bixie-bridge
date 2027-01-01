export {
  BRIDGE_SPEC, BRIDGE_VERSION, EVENT_TYPES,
  BridgeValidationError, createEnvelope, validateEnvelope
} from "./core/envelope.js";

export { EventDeduplicator } from "./core/deduplicator.js";
export { AttachmentTransferError, AttachmentTransferManager, createUniversalBridge, createBridgeConfig, installBridgeScaffold } from "./universal.js";
export { KeyedTaskQueue } from "./core/task-queue.js";
export { createDiagnosticReport, diagnoseProject, formatDiagnosticReport } from "./core/diagnostics.js";
export { BridgeAdapter } from "./adapters/router.js";
export { IdentityMap } from "./core/identity-map.js";
export { CallbackDriver, BridgeDriverError } from "./compat/driver.js";
export { MatadorDriver } from "./drivers/matador.js";
export { analyzeProject, formatAnalysisReport } from "./migrator/analyzer.js";
export { FRAMEWORK_CATALOG, detectFrameworks } from "./migrator/frameworks.js";
export { applyDiscordToMatadorMigration, applyPythonDiscordToMatadorMigration } from "./migrator/apply.js";
export * as DiscordCompat from "./compat/discord.js";

export {
  getPermissionMappings,
  translateDiscordPermissions,
  translateMatadorPermissions,
  inspectPermissions,
  evaluatePermissions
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
export { serverLifecycleEvent, memberLifecycleEvent, reactionLifecycleEvent } from "./adapters/lifecycle.js";

export * from "./compat/discord.js";

export { default } from "./compat/discord.js";

export { detectSourceLanguage, normalizeSnippetFilename, supportedSourceLanguages } from "./migrator/language.js";
export { getAvailableTranslationRoutes, getProjectTranslationRoute, translateSourcePreview } from "./migrator/translation.js";
export { erisMessageEvent, erisChannelEvent, erisRoleEvent } from "./adapters/eris.js";
export { discordenoMessageEvent, discordenoChannelEvent, discordenoRoleEvent } from "./adapters/discordeno.js";
export { erisMessageToMatadorCards, discordenoMessageToMatadorCards } from "./translators/sdk-messages.js";
