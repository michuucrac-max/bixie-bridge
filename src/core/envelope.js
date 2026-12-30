// credits to nachikiu and ellie — protocol implementation contributor attribution.
import { randomUUID } from "node:crypto";

export const BRIDGE_SPEC = "bixie-bridge";
export const BRIDGE_VERSION = 1;

export const EVENT_TYPES = new Set([
  "role.created", "role.updated", "role.deleted",
  "channel.created", "channel.updated", "channel.deleted",
  "message.created", "message.updated", "message.deleted",
  "server.created", "server.updated", "server.deleted",
  "member.joined", "member.updated", "member.left", "member.roles.updated",
  "reaction.added", "reaction.removed"
]);

const PLATFORM_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

export function isPlatformId(value) {
  return typeof value === "string" && value.length <= 64 && PLATFORM_PATTERN.test(value);
}
const RESOURCE_TYPES = new Set(["server", "role", "channel", "message", "member", "reaction"]);

export class BridgeValidationError extends TypeError {
  constructor(message) {
    super(message);
    this.name = "BridgeValidationError";
  }
}

function requireText(value, field, maxLength = 128) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new BridgeValidationError(field + " must be a non-empty string of at most " + maxLength + " characters.");
  }
  return value.trim();
}

export function validateEnvelope(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BridgeValidationError("An event envelope must be a JSON object.");
  }
  if (value.spec !== BRIDGE_SPEC || value.version !== BRIDGE_VERSION) {
    throw new BridgeValidationError("Unsupported Bixie Bridge protocol or version.");
  }
  requireText(value.event_id, "event_id");
  if (!EVENT_TYPES.has(value.event_type)) {
    throw new BridgeValidationError("event_type is not supported by protocol v1.");
  }
  if (typeof value.occurred_at !== "string" || Number.isNaN(Date.parse(value.occurred_at))) {
    throw new BridgeValidationError("occurred_at must be a valid date-time string.");
  }
  if (!value.source || typeof value.source !== "object" || Array.isArray(value.source)) {
    throw new BridgeValidationError("source must be an object.");
  }
  if (!isPlatformId(value.source.platform)) {
    throw new BridgeValidationError("source.platform must be discord or matador.");
  }
  requireText(value.source.server_id, "source.server_id");
  if (!RESOURCE_TYPES.has(value.source.resource_type)) {
    throw new BridgeValidationError("source.resource_type is not supported.");
  }
  requireText(value.source.resource_id, "source.resource_id");
  if (!value.payload || typeof value.payload !== "object" || Array.isArray(value.payload)) {
    throw new BridgeValidationError("payload must be a JSON object.");
  }
  if (value.correlation_id !== undefined) requireText(value.correlation_id, "correlation_id");
  if (value.causation_id !== undefined) requireText(value.causation_id, "causation_id");
  return value;
}

export function createEnvelope({
  event_id = randomUUID(),
  event_type,
  occurred_at = new Date().toISOString(),
  correlation_id,
  causation_id,
  source,
  payload
} = {}) {
  const envelope = {
    spec: BRIDGE_SPEC,
    version: BRIDGE_VERSION,
    event_id,
    event_type,
    occurred_at,
    ...(correlation_id ? { correlation_id } : {}),
    ...(causation_id ? { causation_id } : {}),
    source: source && {
      platform: source.platform,
      server_id: String(source.server_id ?? ""),
      resource_type: source.resource_type,
      resource_id: String(source.resource_id ?? "")
    },
    payload
  };
  return validateEnvelope(envelope);
}
