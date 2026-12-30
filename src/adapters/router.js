import { validateEnvelope } from "../core/envelope.js";
import { EventDeduplicator } from "../core/deduplicator.js";
import { KeyedTaskQueue } from "../core/task-queue.js";
import { createDiagnosticReport } from "../core/diagnostics.js";

const PLATFORMS = new Set(["discord", "matador"]);

function validateReference(ref, targetPlatform, resourceType) {
  if (!ref || typeof ref !== "object") {
    throw new TypeError("resolveTarget must return a destination resource reference.");
  }
  if (ref.platform !== targetPlatform) {
    throw new TypeError("The destination reference has the wrong platform.");
  }
  const allowedTargetTypes = resourceType === "message" ? ["channel", "message"] : resourceType === "reaction" ? ["message", "channel", "reaction"] : [resourceType];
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
    deduplicator = new EventDeduplicator(),
    queue = new KeyedTaskQueue()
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
    if (!queue || typeof queue.run !== "function" || typeof queue.snapshot !== "function") throw new TypeError("queue must support run() and snapshot().");
    this.deduplicator = deduplicator;
    this.queue = queue;
    this.stats = { received: 0, delivered: 0, duplicate: 0, ignored: 0, unmapped: 0, failed: 0, checkpointFailures: 0 };
  }

  diagnostics() {
    return createDiagnosticReport({ platform: this.targetPlatform, connected: null, queue: this.queue,
      counters: { ...this.stats }, capabilities: ["event.validate", "event.deduplicate", "event.translate", "event.route", "per-server-queue"] });
  }

  async handle(input) {
    const event = validateEnvelope(input);
    this.stats.received += 1;
    if (event.source.platform !== this.sourcePlatform) {
      throw new TypeError("This adapter accepts events from " + this.sourcePlatform + " only.");
    }

    if (await this.shouldIgnore(event)) { this.stats.ignored += 1; return { status: "ignored", event_id: event.event_id }; }
    if (await this.hasProcessed(event.event_id, event)) {
      this.stats.duplicate += 1;
      return { status: "duplicate", event_id: event.event_id };
    }
    if (this.deduplicator.hasOrRemember(event.event_id)) {
      this.stats.duplicate += 1;
      return { status: "duplicate", event_id: event.event_id };
    }

    try {
      const targetResult = await this.resolveTarget(event.source, event);
      if (!targetResult) {
        this.deduplicator.forget(event.event_id);
        this.stats.unmapped += 1;
        return { status: "unmapped", event_id: event.event_id };
      }
      const target = validateReference(targetResult, this.targetPlatform, event.source.resource_type);
      const translation = await this.translate(event, target);
      if (!translation || typeof translation !== "object" || Array.isArray(translation)) {
        throw new TypeError("translate must return an object with the converted payload.");
      }
      const warnings = warningsFrom(translation);
      if (warnings.length) await this.onWarnings(warnings, { event, target, translation });

      const receipt = await this.queue.run(target.server_id, () => this.deliver({ event, target, translation }));
      try {
        await this.recordProcessed(event.event_id, { event, target, receipt });
      } catch (error) {
        this.stats.delivered += 1;
        this.stats.checkpointFailures += 1;
        return {
          status: "delivered_uncheckpointed",
          event_id: event.event_id,
          target,
          warnings,
          receipt,
          checkpoint_error: error instanceof Error ? error.message : String(error)
        };
      }
      this.stats.delivered += 1;
      return { status: "delivered", event_id: event.event_id, target, warnings, receipt };
    } catch (error) {
      this.stats.failed += 1;
      this.deduplicator.forget(event.event_id);
      throw error;
    }
  }
}
