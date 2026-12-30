import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { BridgeAdapter } from "./adapters/router.js";

const PLATFORM_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const DEFAULT_MAX_FILE = 25 * 1024 * 1024;
const DEFAULT_MAX_TOTAL = 50 * 1024 * 1024;

export class AttachmentTransferError extends Error {
  constructor(message, code = "ATTACHMENT_TRANSFER_FAILED", options = {}) {
    super(message, options);
    this.name = "AttachmentTransferError";
    this.code = code;
    if (options.retryable === true) this.retryable = true;
  }
}

function validatePlatform(value, field) {
  if (typeof value !== "string" || value.length > 64 || !PLATFORM_ID.test(value)) {
    throw new TypeError(field + " must be a safe platform identifier such as discord, matador or matrix.");
  }
  return value;
}

function normalizeAttachment(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AttachmentTransferError("Attachment descriptor must be an object.", "INVALID_ATTACHMENT");
  const rawFilename = String(value.filename ?? value.name ?? "").normalize("NFKC");
  if (/[\/\\\u0000-\u001F\u007F]/.test(rawFilename)) throw new AttachmentTransferError("Attachment filename contains path separators or control characters.", "INVALID_FILENAME");
  const filename = rawFilename.replace(/\s+/g, " ").trim().slice(0, 255);
  if (!filename || filename === "." || filename === "..") throw new AttachmentTransferError("Attachment filename is empty or unsafe.", "INVALID_FILENAME");
  const content_type = String(value.content_type ?? value.contentType ?? "application/octet-stream").trim().toLowerCase();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(content_type)) throw new AttachmentTransferError("Attachment MIME type is invalid.", "INVALID_CONTENT_TYPE");
  const size = value.size == null ? undefined : value.size;
  if (size !== undefined && (!Number.isSafeInteger(size) || size < 0)) throw new AttachmentTransferError("Attachment size must be a non-negative safe integer.", "INVALID_SIZE");
  const sha256 = value.sha256 == null ? undefined : String(value.sha256).toLowerCase();
  if (sha256 !== undefined && !/^[a-f0-9]{64}$/.test(sha256)) throw new AttachmentTransferError("Attachment SHA-256 is invalid.", "INVALID_CHECKSUM");
  return { ...(value.id != null ? { id: String(value.id) } : {}), filename, content_type,
    ...(size !== undefined ? { size } : {}), ...(sha256 ? { sha256 } : {}), ...(typeof value.url === "string" ? { url: value.url } : {}) };
}

async function* byteChunks(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) { yield Buffer.from(value); return; }
  if (typeof value === "string" || !value || typeof value[Symbol.asyncIterator] !== "function") {
    throw new AttachmentTransferError("download() must return bytes, a Node readable stream or an async iterable.", "INVALID_DOWNLOAD_STREAM");
  }
  for await (const chunk of value) {
    if (!Buffer.isBuffer(chunk) && !(chunk instanceof Uint8Array)) throw new AttachmentTransferError("Download stream yielded a non-byte chunk.", "INVALID_DOWNLOAD_STREAM");
    yield Buffer.from(chunk);
  }
}

function canRetry(error) {
  return error?.retryable === true || [408, 425, 429, 502, 503, 504].includes(Number(error?.statusCode ?? error?.status));
}

export class AttachmentTransferManager {
  constructor({ download, upload, maxFileSizeBytes = DEFAULT_MAX_FILE, maxTotalBytes = DEFAULT_MAX_TOTAL,
    maxFiles = 10, allowedMimeTypes = null, maxRetries = 1, retryDelayMs = 250, onLog = () => {} } = {}) {
    if (typeof download !== "function" || typeof upload !== "function") throw new TypeError("download() and upload() callbacks are required.");
    for (const [name, value] of Object.entries({ maxFileSizeBytes, maxTotalBytes, maxFiles })) {
      if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(name + " must be a positive integer.");
    }
    if (maxTotalBytes < maxFileSizeBytes) throw new TypeError("maxTotalBytes must be at least maxFileSizeBytes.");
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) throw new TypeError("maxRetries must be from 0 to 5.");
    if (!Number.isFinite(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 30000) throw new TypeError("retryDelayMs must be from 0 to 30000.");
    if (allowedMimeTypes !== null && (!Array.isArray(allowedMimeTypes) || allowedMimeTypes.some(x => typeof x !== "string"))) throw new TypeError("allowedMimeTypes must be an array or null.");
    if (typeof onLog !== "function") throw new TypeError("onLog must be a function.");
    Object.assign(this, { download, upload, maxFileSizeBytes, maxTotalBytes, maxFiles, allowedMimeTypes, maxRetries, retryDelayMs, onLog });
    this.stats = { transferred: 0, failed: 0, bytes: 0, retries: 0 };
  }

  async transferMany(attachments, context = {}) {
    if (!Array.isArray(attachments)) throw new TypeError("attachments must be an array.");
    if (attachments.length > this.maxFiles) throw new AttachmentTransferError("Message exceeds maxFiles.", "TOO_MANY_FILES");
    const descriptors = attachments.map(normalizeAttachment);
    if (descriptors.reduce((sum, item) => sum + (item.size ?? 0), 0) > this.maxTotalBytes) throw new AttachmentTransferError("Message exceeds maxTotalBytes.", "TOTAL_TOO_LARGE");
    const results = [];
    let total = 0;
    for (const descriptor of descriptors) {
      if (descriptor.size !== undefined && descriptor.size > this.maxFileSizeBytes) throw new AttachmentTransferError("Attachment exceeds maxFileSizeBytes.", "FILE_TOO_LARGE");
      if (this.allowedMimeTypes && !this.allowedMimeTypes.some(rule => rule === descriptor.content_type || (rule.endsWith("/*") && descriptor.content_type.startsWith(rule.slice(0, -1))))) {
        throw new AttachmentTransferError("Attachment MIME type is not allowed.", "MIME_NOT_ALLOWED");
      }
      const budget = Math.min(this.maxFileSizeBytes, this.maxTotalBytes - total);
      if (descriptor.size !== undefined && descriptor.size > budget) throw new AttachmentTransferError("Attachment exceeds the remaining message budget.", "TOTAL_TOO_LARGE");
      const result = await this._transferOne(descriptor, context, budget);
      total += result.size;
      results.push(result);
    }
    return results;
  }

  async _transferOne(descriptor, context, budget) {
    const identity = [context.event?.event_id ?? "", context.target?.server_id ?? "", context.target?.resource_id ?? "",
      descriptor.id ?? "", descriptor.filename, descriptor.size ?? ""].join("|");
    const idempotencyKey = createHash("sha256").update(identity).digest("hex");
    for (let attempt = 0; ; attempt += 1) {
      try {
        const downloaded = await this.download(descriptor, { ...context, attempt });
        let size = 0, consumed = false;
        const digest = createHash("sha256");
        const stream = (async function* () {
          for await (const chunk of byteChunks(downloaded)) {
            size += chunk.length;
            if (size > budget) throw new AttachmentTransferError("Downloaded stream exceeds configured limits.", "FILE_TOO_LARGE");
            digest.update(chunk);
            yield chunk;
          }
          consumed = true;
        })();
        const destination = await this.upload({ attachment: descriptor, filename: descriptor.filename,
          contentType: descriptor.content_type, size: descriptor.size, stream, idempotencyKey, context });
        if (!consumed) throw new AttachmentTransferError("upload() returned before consuming the full file stream.", "STREAM_NOT_CONSUMED");
        if (descriptor.size !== undefined && descriptor.size !== size) throw new AttachmentTransferError("Downloaded size differs from declared size.", "SIZE_MISMATCH");
        const sha256 = digest.digest("hex");
        if (descriptor.sha256 && descriptor.sha256 !== sha256) throw new AttachmentTransferError("Downloaded checksum differs from source metadata.", "CHECKSUM_MISMATCH");
        this.stats.transferred += 1;
        this.stats.bytes += size;
        try { this.onLog({ level: "info", component: "attachment-transfer", event: "transferred", filename: descriptor.filename, size, sha256 }); } catch {}
        const fallback = { filename: descriptor.filename, content_type: descriptor.content_type, size, sha256 };
        return { filename: descriptor.filename, content_type: descriptor.content_type, size, sha256, destination, attachment: destination ?? fallback };
      } catch (error) {
        this.stats.failed += 1;
        if (!canRetry(error) || attempt >= this.maxRetries) throw error;
        this.stats.retries += 1;
        try { this.onLog({ level: "warning", component: "attachment-transfer", event: "retry", filename: descriptor.filename, attempt: attempt + 1 }); } catch {}
        await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * (attempt + 1)));
      }
    }
  }

  diagnostics() {
    return { limits: { maxFileSizeBytes: this.maxFileSizeBytes, maxTotalBytes: this.maxTotalBytes, maxFiles: this.maxFiles }, stats: { ...this.stats } };
  }
}

export function createUniversalBridge({ source, target, sourcePlatform, targetPlatform, config = {}, onError = () => {} } = {}) {
  sourcePlatform = validatePlatform(sourcePlatform ?? config.source?.platform, "sourcePlatform");
  targetPlatform = validatePlatform(targetPlatform ?? config.target?.platform, "targetPlatform");
  if (sourcePlatform === targetPlatform) throw new TypeError("Source and target platforms must be different.");
  if (typeof source?.connect !== "function" || typeof target?.connect !== "function") throw new TypeError("Both source.connect() and target.connect() are required.");
  for (const name of ["resolveTarget", "translate", "deliver"]) if (typeof target?.[name] !== "function") throw new TypeError("target." + name + "() is required.");

  let fileTransfer = null;
  const limits = config.attachments ?? {};
  if (limits.enabled === true) {
    if (typeof source.downloadAttachment !== "function" || typeof target.uploadAttachment !== "function") {
      throw new TypeError("File transfer is enabled but source.downloadAttachment() and target.uploadAttachment() are required.");
    }
    fileTransfer = new AttachmentTransferManager({
      download: source.downloadAttachment.bind(source),
      upload: target.uploadAttachment.bind(target),
      maxFileSizeBytes: limits.maxFileSizeBytes ?? DEFAULT_MAX_FILE,
      maxTotalBytes: limits.maxTotalBytes ?? DEFAULT_MAX_TOTAL,
      maxFiles: limits.maxFiles ?? 10,
      allowedMimeTypes: limits.allowedMimeTypes ?? null,
      maxRetries: limits.maxRetries ?? 1
    });
  }

  const adapter = new BridgeAdapter({
    sourcePlatform, targetPlatform,
    resolveTarget: target.resolveTarget.bind(target),
    translate: target.translate.bind(target),
    deliver: async context => {
      const attachments = context.translation?.attachments;
      if (attachments !== undefined && !Array.isArray(attachments)) throw new TypeError("translation.attachments must be an array.");
      let translation = context.translation;
      if (attachments?.length) {
        if (!fileTransfer) throw new TypeError("This bridge has file attachments, but file transfer is disabled or no connector is configured.");
        const moved = await fileTransfer.transferMany(attachments, context);
        translation = { ...translation, attachments: moved.map(item => item.attachment),
          attachment_transfer: { count: moved.length, total_bytes: moved.reduce((sum, item) => sum + item.size, 0) } };
      }
      return target.deliver({ ...context, translation });
    }
  });

  let connected = false, closed = false;
  const handleEvent = event => adapter.handle(event).catch(error => {
    try { onError(error, event); } catch {}
    return { status: "failed", error: error?.message ?? String(error) };
  });

  return {
    adapter,
    async connect() {
      if (closed) throw new Error("Bridge connection has been closed.");
      if (connected) return this;
      await target.connect();
      try { await source.connect({ onEvent: handleEvent }); connected = true; return this; }
      catch (error) { await Promise.allSettled([target.disconnect?.()]); throw error; }
    },
    async close() {
      if (closed) return;
      closed = true;
      await Promise.allSettled([source.disconnect?.(), target.disconnect?.()]);
      connected = false;
    },
    diagnostics() {
      return { ...adapter.diagnostics(), bridge: { source: sourcePlatform, target: targetPlatform, connected },
        files: fileTransfer?.diagnostics() ?? null };
    }
  };
}

export function createBridgeConfig({ projectName = "my-bot", sourcePlatform = "discord", targetPlatform = "matador" } = {}) {
  validatePlatform(sourcePlatform, "sourcePlatform");
  validatePlatform(targetPlatform, "targetPlatform");
  if (sourcePlatform === targetPlatform) throw new TypeError("Source and target platforms must be different.");
  return {
    spec: "bixie-bridge-config", version: 1, name: String(projectName || "my-bot").slice(0, 100),
    source: { platform: sourcePlatform }, target: { platform: targetPlatform },
    attachments: { enabled: true, maxFileSizeBytes: DEFAULT_MAX_FILE, maxTotalBytes: DEFAULT_MAX_TOTAL, maxFiles: 10, allowedMimeTypes: null, maxRetries: 1 },
    notes: ["Do not put tokens in this file. Store credentials in environment variables or a secret manager."]
  };
}

const JS_TEMPLATE = [
  'import { readFile } from "node:fs/promises";',
  'import { createUniversalBridge } from "bixie-bridge/universal";',
  'const config = JSON.parse(await readFile(new URL("./bixie-bridge.config.json", import.meta.url), "utf8"));',
  'export function createBridge({ source, target, onError } = {}) {',
  '  return createUniversalBridge({ source, target, config, onError });',
  '}',
  ''
].join("\n");

const PY_TEMPLATE = [
  'import json',
  'from pathlib import Path',
  'from bixie_bridge.universal import create_universal_bridge',
  'CONFIG = json.loads(Path(__file__).with_name("bixie-bridge.config.json").read_text(encoding="utf-8"))',
  'def create_bridge(*, source, target, on_error=None):',
  '    return create_universal_bridge(source=source, target=target, config=CONFIG, on_error=on_error)',
  ''
].join("\n");

export async function installBridgeScaffold(projectPath = process.cwd(), {
  language = "javascript", sourcePlatform = "discord", targetPlatform = "matador", force = false
} = {}) {
  const languages = language === "both" ? ["javascript", "python"] : [language];
  if (languages.some(item => !["javascript", "python"].includes(item))) throw new TypeError("language must be javascript, python or both.");
  const root = path.resolve(projectPath);
  await mkdir(root, { recursive: true });
  const config = createBridgeConfig({ projectName: path.basename(root), sourcePlatform, targetPlatform });
  const files = [["bixie-bridge.config.json", JSON.stringify(config, null, 2) + "\n"]];
  if (languages.includes("javascript")) files.push(["bixie-bridge.js", JS_TEMPLATE]);
  if (languages.includes("python")) files.push(["bixie-bridge.py", PY_TEMPLATE]);
  const created = [], skipped = [];
  for (const [name, body] of files) {
    const destination = path.join(root, name);
    try { await writeFile(destination, body, { encoding: "utf8", flag: force ? "w" : "wx" }); created.push(destination); }
    catch (error) { if (error?.code === "EEXIST" && !force) skipped.push(destination); else throw error; }
  }
  return { project: root, created, skipped, config };
}
