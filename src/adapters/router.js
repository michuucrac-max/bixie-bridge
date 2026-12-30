import { validateEnvelope } from "../core/envelope.js";
import { EventDeduplicator } from "../core/deduplicator.js";

const PLATFORMS = new Set(["discord", "matador"]);

function validateReference(ref, targetPlatform, resourceType) {
  if (!ref || typeof ref !== "object") {
    throw new TypeError("resolveTarget must return a destination resource reference.");
  }
  if (ref.platform !== targetPlatform) {
    throw new TypeError("The destination reference has the wrong platform.");
  }
  const allowedTargetTypes = resourceType === "message" ? ["channel", "message"] : [resourceType];
  if (!allowedTargetTypes.includes(ref.resource_type)) {
    throw new TypeError("The destination resource type is not valid for this source event.");
  }
  for (const field of ["server_id", "resource_id"]) {
    if (typeof ref[field] !== "string" || !ref[field].trim()) {
      throw new TypeError("The destination reference needs a non-empty " + field + ".");
    }
  }
  return {
    platform: ref.platform,
    server_id: ref.server_id,
    resource_type: ref.resource_type,
    resource_id: ref.resource_id
  };
}

function warningsFrom(translation) {
  const values = [
    translation?.warnings,
    translation?.metadata?.warnings,
    translation?.metadata?.unsupported_permissions
  ].filter(Array.isArray).flat();
  return [...new Set(values.map(String))];
}

/**
 * Routes validated Bridge envelopes between host applications.
 *
 * This class deliberately knows nothing about either platform SDK. Hosts
 * supply ID lookup, translation selection and the final native API call.
 */
export class BridgeAdapter {
  constructor({
    sourcePlatform,
    targetPlatform,
    resolveTarget,
    translate,
    deliver,
    shouldIgnore = async () => false,
    hasProcessed = async () => false,
    recordProcessed = async () => {},
    onWarnings = async () => {},
    deduplicator = new EventDeduplicator()
  } = {}) {
    if (!PLATFORMS.has(sourcePlatform) || !PLATFORMS.has(targetPlatform) || sourcePlatform === targetPlatform) {
      throw new TypeError("BridgeAdapter requires different sourcePlatform and targetPlatform values.");
    }
    for (const [name, callback] of Object.entries({ resolveTarget, translate, deliver })) {
      if (typeof callback !== "function") {
        throw new TypeError(name + " must be a function.");
      }
    }
    for (const [name, callback] of Object.entries({ shouldIgnore, hasProcessed, recordProcessed, onWarnings })) {
      if (typeof callback !== "function") {
        throw new TypeError(name + " must be a function.");
      }
    }
    if (!deduplicator || typeof deduplicator.hasOrRemember !== "function" || typeof deduplicator.forget !== "function") {
      throw new TypeError("deduplicator must support hasOrRemember() and forget().");
    }

    this.sourcePlatform = sourcePlatform;
    this.targetPlatform = targetPlatform;
    this.resolveTarget = resolveTarget;
    this.translate = translate;
    this.deliver = deliver;
    this.shouldIgnore = shouldIgnore;
    this.hasProcessed = hasProcessed;
    this.recordProcessed = recordProcessed;
    this.onWarnings = onWarnings;
    this.deduplicator = deduplicator;
  }

  async handle(input) {
    const event = validateEnvelope(input);
    if (event.source.platform !== this.sourcePlatform) {
      throw new TypeError("This adapter accepts events from " + this.sourcePlatform + " only.");
    }

    if (await this.shouldIgnore(event)) return { status: "ignored", event_id: event.event_id };
    if (await this.hasProcessed(event.event_id, event)) {
      return { status: "duplicate", event_id: event.event_id };
    }
    if (this.deduplicator.hasOrRemember(event.event_id)) {
      return { status: "duplicate", event_id: event.event_id };
    }

    try {
      const targetResult = await this.resolveTarget(event.source, event);
      if (!targetResult) {
        this.deduplicator.forget(event.event_id);
        return { status: "unmapped", event_id: event.event_id };
      }
      const target = validateReference(targetResult, this.targetPlatform, event.source.resource_type);
      const translation = await this.translate(event, target);
      if (!translation || typeof translation !== "object" || Array.isArray(translation)) {
        throw new TypeError("translate must return an object with the converted payload.");
      }
      const warnings = warningsFrom(translation);
      if (warnings.length) await this.onWarnings(warnings, { event, target, translation });

      const receipt = await this.deliver({ event, target, translation });
      try {
        await this.recordProcessed(event.event_id, { event, target, receipt });
      } catch (error) {
        return {
          status: "delivered_uncheckpointed",
          event_id: event.event_id,
          target,
          warnings,
          receipt,
          checkpoint_error: error instanceof Error ? error.message : String(error)
        };
      }
      return { status: "delivered", event_id: event.event_id, target, warnings, receipt };
    } catch (error) {
      this.deduplicator.forget(event.event_id);
      throw error;
    }
  }
}
