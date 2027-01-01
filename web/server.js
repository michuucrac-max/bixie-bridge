import { createReadStream, createWriteStream } from "node:fs";
import {
  lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { pipeline } from "node:stream/promises";
import Busboy from "@fastify/busboy";
import yauzl from "yauzl";
import yazl from "yazl";
import { createTwoFilesPatch } from "diff";
import { analyzeProject } from "../src/migrator/analyzer.js";
import { applyDiscordToMatadorMigration, applyPythonDiscordToMatadorMigration } from "../src/migrator/apply.js";
import { detectSourceLanguage, normalizeSnippetFilename, supportedSourceLanguages } from "../src/migrator/language.js";
import { getAvailableTranslationRoutes, getProjectTranslationRoute, translateSourcePreview } from "../src/migrator/translation.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, "public");
const DEFAULT_STORAGE_ROOT = path.join(tmpdir(), "bixie-bridge-web");
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const SUPPORTED_SOURCE_EXTENSIONS = new Set([
  ...supportedSourceLanguages().map(language => language.extension),
  ".mjs", ".cjs", ".htm", ".kts"
]);
const MAX_SNIPPET_BODY_BYTES = 128 * 1024;
const MAX_SNIPPET_CODE_BYTES = 96 * 1024;
const MAX_SNIPPET_REQUESTS_PER_WINDOW = 30;
const MAX_ENTRY_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_UNPACKED_BYTES = 120 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 4000;
const MAX_ACTIVE_SESSIONS = 25;
const MAX_CONCURRENT_UPLOADS = 3;
const SESSION_TTL_MS = 45 * 60 * 1000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_UPLOADS_PER_WINDOW = 5;

const SKIP_DIRS = new Set([
  ".git", ".hg", ".svn", "node_modules", "vendor", "dist", "build",
  ".next", ".nuxt", ".cache", "coverage", "__pycache__", ".venv",
  "venv", ".tox", ".mypy_cache", ".pytest_cache", ".bixie-bridge-backups"
]);
const SAFE_ENV_EXAMPLES = new Set([".env.example", ".env.sample", ".env.template", ".env.bridge.example"]);

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sendJson(response, status, value) {
  if (response.headersSent || response.destroyed) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(value));
}

async function receiveJsonBody(request, maxBytes) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) throw httpError(413, "El contenido supera el límite permitido.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw httpError(400, "El cuerpo de la solicitud no contiene JSON válido.");
  }
}

function applySecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
  );
}

function safeProjectName(filename) {
  const stem = path.basename(filename || "project", path.extname(filename || ""));
  const normalized = stem.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const safe = normalized.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return (safe || "project").slice(0, 48);
}

export function normalizeArchivePath(entryName) {
  if (typeof entryName !== "string" || !entryName || entryName.includes("\0")) {
    throw httpError(400, "El ZIP contiene una ruta de archivo no válida.");
  }
  const normalized = entryName.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw httpError(400, "El ZIP contiene una ruta absoluta y no se puede procesar.");
  }
  const segments = normalized.split("/");
  if (segments.some(segment => segment === "..")) {
    throw httpError(400, "El ZIP contiene una ruta que intenta salir de la carpeta del proyecto.");
  }
  const cleaned = path.posix.normalize(normalized).replace(/^\.\//, "");
  if (!cleaned || cleaned === "." || cleaned.startsWith("../")) {
    throw httpError(400, "El ZIP contiene una ruta de archivo no válida.");
  }
  return cleaned;
}

export function isSensitiveProjectPath(relativePath) {
  const normalized = relativePath.replace(/\\/g, "/");
  const base = path.posix.basename(normalized).toLowerCase();
  if (base === ".env" || (base.startsWith(".env.") && !SAFE_ENV_EXAMPLES.has(base))) return true;
  if ([".npmrc", ".pypirc", "credentials", "credentials.json", "service-account.json"].includes(base)) return true;
  if (/^(id_rsa|id_ed25519|id_ecdsa|known_hosts)$/i.test(base)) return true;
  if (/\.(pem|key|p12|pfx|jks|keystore)$/i.test(base)) return true;
  if (/^(secrets?|credentials?)([._-].*)?\.(json|ya?ml|toml|ini|txt)$/i.test(base)) return true;
  return false;
}

function isExcludedDirectory(relativePath) {
  return relativePath.split("/").some(part => SKIP_DIRS.has(part.toLowerCase()));
}

function openZipEntry(zipFile, entry) {
  return new Promise((resolve, reject) => {
    zipFile.openReadStream(entry, (error, stream) => {
      if (error) reject(error);
      else resolve(stream);
    });
  });
}

/**
 * Extract a ZIP without executing its contents. Rejects traversal, symlinks,
 * duplicate paths, oversized entries and archives with excessive expansion.
 */
export async function extractProjectZip(zipPath, destination) {
  const zipFile = await yauzl.openPromise(zipPath, {
    lazyEntries: true,
    autoClose: false,
    decodeStrings: true,
    strictFileNames: true,
    validateEntrySizes: true
  });
  const result = {
    extractedFiles: 0,
    unpackedBytes: 0,
    omittedFiles: [],
    entryCount: zipFile.entryCount
  };

  try {
    if (zipFile.entryCount > MAX_ARCHIVE_ENTRIES) {
      throw httpError(413, "El ZIP contiene demasiados archivos.");
    }

    for await (const entry of zipFile.eachEntry()) {
      const relativePath = normalizeArchivePath(entry.fileName);
      const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
      const fileType = unixMode & 0o170000;
      if (fileType === 0o120000) {
        throw httpError(400, "El ZIP contiene enlaces simbólicos; por seguridad no se aceptan.");
      }

      const isDirectory = entry.fileName.endsWith("/");
      if (isExcludedDirectory(relativePath)) {
        if (!isDirectory) result.omittedFiles.push(relativePath);
        continue;
      }
      if (isDirectory) {
        await mkdir(path.join(destination, ...relativePath.split("/")), { recursive: true, mode: 0o700 });
        continue;
      }
      if (isSensitiveProjectPath(relativePath)) {
        result.omittedFiles.push(relativePath);
        continue;
      }
      if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
        throw httpError(413, "Un archivo del ZIP supera el límite permitido de 16 MB.");
      }
      result.unpackedBytes += entry.uncompressedSize;
      if (result.unpackedBytes > MAX_TOTAL_UNPACKED_BYTES) {
        throw httpError(413, "El proyecto descomprimido supera el límite de 120 MB.");
      }

      const outputPath = path.resolve(destination, ...relativePath.split("/"));
      const destinationRoot = path.resolve(destination) + path.sep;
      if (!outputPath.startsWith(destinationRoot)) {
        throw httpError(400, "El ZIP contiene una ruta de archivo no segura.");
      }
      await mkdir(path.dirname(outputPath), { recursive: true, mode: 0o700 });
      const input = await openZipEntry(zipFile, entry);
      await pipeline(input, createWriteStream(outputPath, { flags: "wx", mode: 0o600 }));
      result.extractedFiles += 1;
    }
  } finally {
    zipFile.close();
  }

  if (!result.extractedFiles) {
    throw httpError(400, "No encontramos archivos de proyecto válidos dentro del ZIP.");
  }
  return result;
}

async function findProjectRoot(extractDirectory) {
  const entries = await readdir(extractDirectory, { withFileTypes: true });
  const visible = entries.filter(entry => !SKIP_DIRS.has(entry.name.toLowerCase()));
  if (visible.length === 1 && visible[0].isDirectory()) {
    return path.join(extractDirectory, visible[0].name);
  }
  return extractDirectory;
}

function receiveProjectUpload(request, destination) {
  return new Promise((resolve, reject) => {
    let fileSeen = false;
    let fileName = "project.zip";
    let inputType = "zip";
    let fileWrite = Promise.resolve();
    let failure = null;
    const fields = {};

    let parser;
    try {
      parser = new Busboy({
        headers: request.headers,
        limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 2, parts: 3 }
      });
    } catch {
      reject(httpError(400, "La solicitud debe ser una carga multipart/form-data."));
      return;
    }

    parser.on("field", (name, value) => {
      if (name === "targetPlatform") fields.targetPlatform = value;
    });
    parser.on("file", (fieldName, stream, filename) => {
      if (fieldName !== "project" || fileSeen) {
        failure = httpError(400, "Envía un único ZIP o archivo de código en el campo project.");
        stream.resume();
        return;
      }
      fileSeen = true;
      const rawName = String(filename || "project.zip").replace(/\\/g, "/");
      fileName = path.posix.basename(rawName);
      if (!fileName || fileName === "." || fileName === ".." || fileName.includes("\0") || fileName.length > 180) {
        failure = httpError(400, "El nombre del archivo no es válido.");
        stream.resume();
        return;
      }
      const extension = path.extname(fileName).toLowerCase();
      if (extension === ".zip") {
        inputType = "zip";
      } else if (SUPPORTED_SOURCE_EXTENSIONS.has(extension)) {
        inputType = "source";
      } else {
        failure = httpError(
          400,
          "Sube un ZIP o un archivo de código compatible: JavaScript, TypeScript, Python, Java, Kotlin, C#, Go, Rust, PHP, Lua, HTML, CSS o JSON."
        );
        stream.resume();
        return;
      }
      stream.on("limit", () => {
        failure = httpError(413, "El archivo supera el límite de carga de 25 MB.");
      });
      fileWrite = pipeline(stream, createWriteStream(destination, { flags: "wx", mode: 0o600 }))
        .catch(error => { failure = failure || error; });
    });
    parser.on("filesLimit", () => { failure = httpError(400, "Solo puedes subir un ZIP o un único archivo de código."); });
    parser.on("fieldsLimit", () => { failure = httpError(400, "La solicitud contiene demasiados campos."); });
    parser.on("partsLimit", () => { failure = httpError(400, "La solicitud contiene demasiadas partes."); });
    parser.once("error", error => reject(error));
    parser.once("finish", async () => {
      try {
        await fileWrite;
        if (failure) throw failure;
        if (!fileSeen) throw httpError(400, "Selecciona un ZIP o un archivo de código para continuar.");
        if (!fields.targetPlatform) fields.targetPlatform = "matador";
        if (!["matador", "discord"].includes(fields.targetPlatform)) {
          throw httpError(400, "La plataforma de destino no es válida.");
        }
        resolve({ fileName, inputType, fields });
      } catch (error) {
        reject(error);
      }
    });
    request.once("aborted", () => {
      failure = failure || httpError(400, "La carga se interrumpió.");
    });
    request.pipe(parser);
  });
}
function publicReport(report) {
  const copy = structuredClone(report);
  if (copy.project) delete copy.project.root;
  if (copy.migration) delete copy.migration.backup_directory;
  if (copy.scanned?.files?.length > 180) {
    copy.scanned.files_truncated = copy.scanned.files.length - 180;
    copy.scanned.files = copy.scanned.files.slice(0, 180);
  }
  return copy;
}

function canPrepareMigration(session) {
  return !session.prepared &&
    Boolean(getProjectTranslationRoute(session.analysis, session.targetPlatform)) &&
    session.analysis.migration?.source_modified !== true;
}

async function buildPatches(session, migrationResult) {
  const backupRoot = path.resolve(session.projectRoot, migrationResult.backup_directory);
  const changedFiles = migrationResult.changed_files || [
    ...(migrationResult.source_files_rewritten || []),
    ...(migrationResult.manifest_modified === false ? [] : ["package.json"]),
    ...(migrationResult.env_example_created ? [".env.bridge.example"] : [])
  ];
  const patches = [];

  for (const relativePath of [...new Set(changedFiles)].slice(0, 40)) {
    const originalPath = path.resolve(backupRoot, relativePath);
    const currentPath = path.resolve(session.projectRoot, relativePath);
    let original = "";
    let created = true;
    try {
      original = await readFile(originalPath, "utf8");
      created = false;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const current = await readFile(currentPath, "utf8");
    const patch = createTwoFilesPatch(
      relativePath, relativePath, original, current,
      created ? "nuevo" : "antes", "después"
    );
    patches.push({
      path: relativePath,
      patch: patch.slice(0, 14000),
      truncated: patch.length > 14000,
      ...(created ? { created: true } : {})
    });
  }
  return patches;
}

function getSession(sessions, id) {
  if (!/^[a-f0-9]{64}$/.test(id || "")) return null;
  const session = sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id);
    void rm(session.directory, { recursive: true, force: true });
    return null;
  }
  return session;
}

async function collectOutputFiles(projectRoot) {
  const files = [];
  async function walk(directory, prefix = "") {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const relative = prefix ? prefix + "/" + entry.name : entry.name;
      if (isExcludedDirectory(relative)) continue;
      if (isSensitiveProjectPath(relative)) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute, relative);
      } else if (entry.isFile()) {
        const info = await lstat(absolute);
        if (info.isSymbolicLink()) continue;
        files.push({ absolute, relative });
      }
    }
  }
  await walk(projectRoot);
  return files;
}

function downloadProject(response, session) {
  void (async () => {
    const zip = new yazl.ZipFile();
    const files = await collectOutputFiles(session.projectRoot);
    for (const file of files) {
      zip.addFile(file.absolute, file.relative, { compress: true });
    }
    const report = publicReport(session.analysis);
    report.upload = {
      original_archive: session.originalName,
      omitted_sensitive_or_generated_files: session.extraction.omittedFiles.length,
      temporary_processing: true
    };
    zip.addBuffer(Buffer.from(JSON.stringify(report, null, 2) + "\n"), "BIXIE-BRIDGE-REPORT.json");
    const suffix = session.prepared ? "prepared" : "review-copy";
    const downloadName = safeProjectName(session.originalName) + "-bixie-bridge-" + suffix + ".zip";
    response.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": "attachment; filename=\"" + downloadName + "\"",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    zip.outputStream.on("error", error => {
      if (!response.destroyed) response.destroy(error);
    });
    zip.outputStream.pipe(response);
    zip.end();
  })().catch(error => {
    if (!response.headersSent) sendJson(response, 500, { error: "No se pudo generar el ZIP de salida." });
    else response.destroy(error);
  });
}

function createRateLimiter(maxAttempts = MAX_UPLOADS_PER_WINDOW, limitMessage = "Has alcanzado el límite temporal de cargas. Inténtalo más tarde.") {
  const attempts = new Map();
  return function checkRateLimit(ip) {
    const now = Date.now();
    const previous = attempts.get(ip) || [];
    const recent = previous.filter(timestamp => now - timestamp < RATE_WINDOW_MS);
    if (recent.length >= maxAttempts) {
      attempts.set(ip, recent);
      throw httpError(429, limitMessage);
    }
    recent.push(now);
    attempts.set(ip, recent);
    if (attempts.size > 500) {
      for (const [key, values] of attempts) {
        if (!values.some(timestamp => now - timestamp < RATE_WINDOW_MS)) attempts.delete(key);
      }
    }
  };
}

export function createBridgeWebServer(options = {}) {
  const storageRoot = path.resolve(options.storageRoot || DEFAULT_STORAGE_ROOT);
  const sessionTtlMs = options.sessionTtlMs || SESSION_TTL_MS;
  const sessions = new Map();
  const rateLimit = createRateLimiter();
  const snippetRateLimit = createRateLimiter(
    MAX_SNIPPET_REQUESTS_PER_WINDOW,
    "Has alcanzado el límite temporal de análisis de fragmentos. Inténtalo más tarde."
  );
  let activeUploads = 0;
  let activeSnippetPreviews = 0;

  async function removeSession(id, session) {
    sessions.delete(id);
    await rm(session.directory, { recursive: true, force: true });
  }

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now) void removeSession(id, session);
    }
  }, 60_000);
  cleanupTimer.unref?.();

  const server = createServer(async (request, response) => {
    applySecurityHeaders(response);
    const requestUrl = new URL(request.url || "/", "http://localhost");
    const pathname = requestUrl.pathname;

    if (request.method === "GET" && pathname === "/healthz") {
      sendJson(response, 200, { status: "ok", service: "bixie-bridge-web" });
      return;
    }

    if (request.method === "GET" && pathname === "/api/routes") {
      sendJson(response, 200, {
        target: "matador",
        routes: getAvailableTranslationRoutes()
      });
      return;
    }


    if (request.method === "POST" && pathname === "/api/snippets/preview") {
      let ownsPreviewSlot = false;
      let directory = null;
      try {
        const origin = request.headers.origin;
        if (origin) {
          let originHost = "";
          try { originHost = new URL(origin).host; } catch {}
          if (!originHost || originHost !== request.headers.host) {
            throw httpError(403, "El análisis debe originarse en esta página.");
          }
        }
        if (!String(request.headers["content-type"] || "").toLowerCase().includes("application/json")) {
          throw httpError(415, "Envía el código como JSON.");
        }
        const contentLength = Number(request.headers["content-length"] || 0);
        if (contentLength > MAX_SNIPPET_BODY_BYTES) {
          throw httpError(413, "El fragmento supera el límite permitido.");
        }
        if (activeSnippetPreviews >= 4) {
          throw httpError(503, "Bridge está analizando otros fragmentos. Inténtalo de nuevo.");
        }
        const forwardedIp = process.env.TRUST_PROXY === "1" && typeof request.headers["x-forwarded-for"] === "string"
          ? request.headers["x-forwarded-for"].split(",")[0].trim()
          : null;
        snippetRateLimit(forwardedIp || request.socket.remoteAddress || "unknown");
        activeSnippetPreviews += 1;
        ownsPreviewSlot = true;

        const body = await receiveJsonBody(request, MAX_SNIPPET_BODY_BYTES);
        const code = body?.code;
        if (typeof code !== "string" || !code.trim()) {
          throw httpError(400, "Pega un fragmento de código antes de analizarlo.");
        }
        if (Buffer.byteLength(code, "utf8") > MAX_SNIPPET_CODE_BYTES) {
          throw httpError(413, "El código supera el límite de 96 KB.");
        }
        const fileName = typeof body.fileName === "string" ? body.fileName.trim() : "snippet.js";
        if (
          !fileName || fileName.length > 80 || path.basename(fileName) !== fileName ||
          !/^[a-zA-Z0-9._-]+$/.test(fileName)
        ) {
          throw httpError(400, "Usa un nombre de archivo sencillo, sin carpetas ni caracteres especiales.");
        }
        const acceptedExtensions = new Set([
          ...supportedSourceLanguages().map(language => language.extension),
          ".mjs", ".cjs", ".htm", ".kts"
        ]);
        const originalExtension = path.extname(fileName).toLowerCase();
        if (!acceptedExtensions.has(originalExtension)) {
          throw httpError(400, "La extensión del archivo no está admitida. Bridge reconoce JavaScript, TypeScript, Python, Java, Kotlin, C#, Go, Rust, PHP, Lua, HTML, CSS y JSON.");
        }
        const targetPlatform = body.targetPlatform;
        if (!["discord", "matador"].includes(targetPlatform)) {
          throw httpError(400, "Selecciona una plataforma de destino válida.");
        }

        const requestedLanguageId = typeof body.languageId === "string" ? body.languageId : "auto";
        const availableLanguages = supportedSourceLanguages();
        if (requestedLanguageId !== "auto" && !availableLanguages.some(language => language.id === requestedLanguageId)) {
          throw httpError(400, "El lenguaje seleccionado no está disponible en Bridge.");
        }
        const detectedLanguage = detectSourceLanguage(code, fileName);
        const selectedLanguage = requestedLanguageId === "auto"
          ? detectedLanguage
          : {
              ...availableLanguages.find(language => language.id === requestedLanguageId),
              confidence: 1,
              detected_by: "manual",
              extension_mismatch: path.extname(fileName).toLowerCase() !== availableLanguages.find(language => language.id === requestedLanguageId).extension
            };
        const language = selectedLanguage;
        const effectiveFileName = language.extension_mismatch
          ? normalizeSnippetFilename(fileName, language)
          : fileName;
        directory = await mkdtemp(path.join(tmpdir(), "bixie-bridge-snippet-"));
        await writeFile(path.join(directory, effectiveFileName), code, { flag: "wx", mode: 0o600 });
        const analysis = await analyzeProject(directory, { targetPlatform });
        analysis.project.name = fileName;
        analysis.detected_language = language;

        const translation = translateSourcePreview({ code, analysis, targetPlatform, language });
        sendJson(response, 200, {
          analysis: publicReport(analysis),
          translation,
          language,
          analyzed_file_name: effectiveFileName
        });
      } catch (error) {
        sendJson(response, error.status || 400, { error: error.message || "No se pudo analizar el fragmento." });
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true });
        if (ownsPreviewSlot) activeSnippetPreviews = Math.max(0, activeSnippetPreviews - 1);
      }
      return;
    }

    if (request.method === "POST" && pathname === "/api/projects") {
      let ownsUploadSlot = false;
      let directory = null;
      try {
        const origin = request.headers.origin;
        if (origin) {
          let originHost = "";
          try { originHost = new URL(origin).host; } catch {}
          if (!originHost || originHost !== request.headers.host) throw httpError(403, "La carga debe originarse en esta página.");
        }
        if (activeUploads >= MAX_CONCURRENT_UPLOADS) throw httpError(503, "El servicio está procesando otras cargas. Inténtalo de nuevo.");
        if (sessions.size >= MAX_ACTIVE_SESSIONS) throw httpError(503, "El servicio alcanzó su capacidad temporal. Inténtalo más tarde.");
        const contentLength = Number(request.headers["content-length"] || 0);
        if (contentLength > MAX_UPLOAD_BYTES + 1024 * 1024) {
          throw httpError(413, "La carga supera el límite de 25 MB.");
        }
        const forwardedIp = process.env.TRUST_PROXY === "1" && typeof request.headers["x-forwarded-for"] === "string"
          ? request.headers["x-forwarded-for"].split(",")[0].trim()
          : null;
        rateLimit(forwardedIp || request.socket.remoteAddress || "unknown");
        activeUploads += 1;
        ownsUploadSlot = true;
        await mkdir(storageRoot, { recursive: true, mode: 0o700 });
        directory = await mkdtemp(path.join(storageRoot, "job-"));
        const uploadPath = path.join(directory, "upload.bin");
        const uploaded = await receiveProjectUpload(request, uploadPath);
        const extractedRoot = path.join(directory, "unpacked");
        let extraction;
        let projectRoot;

        if (uploaded.inputType === "zip") {
          extraction = await extractProjectZip(uploadPath, extractedRoot);
          projectRoot = await findProjectRoot(extractedRoot);
        } else {
          const sourceInfo = await stat(uploadPath);
          if (sourceInfo.size > MAX_ENTRY_BYTES) {
            throw httpError(413, "El archivo de código supera el límite individual de 16 MB.");
          }
          const sourceBuffer = await readFile(uploadPath);
          if (sourceBuffer.includes(0)) {
            throw httpError(400, "El archivo seleccionado contiene datos binarios; sube un archivo de código de texto.");
          }
          const source = sourceBuffer.toString("utf8");
          const detectedLanguage = detectSourceLanguage(source, uploaded.fileName);
          const safeFileName = normalizeSnippetFilename(uploaded.fileName, detectedLanguage);
          await mkdir(extractedRoot, { recursive: true, mode: 0o700 });
          await writeFile(path.join(extractedRoot, safeFileName), source, { flag: "wx", mode: 0o600 });
          extraction = {
            extractedFiles: 1,
            unpackedBytes: Buffer.byteLength(source, "utf8"),
            omittedFiles: [],
            entryCount: 1
          };
          projectRoot = extractedRoot;
        }
        await rm(uploadPath, { force: true });
        const analysis = await analyzeProject(projectRoot, { targetPlatform: uploaded.fields.targetPlatform });
        if (uploaded.inputType === "source" && analysis.project) {
          analysis.project.name = safeProjectName(uploaded.fileName);
        }
        const id = randomBytes(32).toString("hex");
        const session = {
          directory,
          projectRoot,
          originalName: safeProjectName(uploaded.fileName),
          targetPlatform: uploaded.fields.targetPlatform,
          extraction,
          analysis,
          prepared: false,
          patches: [],
          createdAt: Date.now(),
          expiresAt: Date.now() + sessionTtlMs
        };
        sessions.set(id, session);
        sendJson(response, 201, {
          id,
          analysis: publicReport(analysis),
          can_prepare: canPrepareMigration(session),
          prepared: false,
          expires_at: session.expiresAt,
          upload: {
            archive_name: uploaded.fileName,
            file_name: uploaded.fileName,
            input_type: uploaded.inputType,
            extracted_files: extraction.extractedFiles,
            omitted_sensitive_or_generated_files: extraction.omittedFiles.length,
            omitted_file_names: extraction.omittedFiles.slice(0, 30),
            max_upload_bytes: MAX_UPLOAD_BYTES
          }
        });
      } catch (error) {
        if (directory) await rm(directory, { recursive: true, force: true });
        sendJson(response, error.status || 400, { error: error.message || "No se pudo analizar el proyecto." });
      } finally {
        if (ownsUploadSlot) activeUploads = Math.max(0, activeUploads - 1);
      }
      return;
    }

    const projectMatch = pathname.match(/^\/api\/projects\/([a-f0-9]{64})$/);
    const prepareMatch = pathname.match(/^\/api\/projects\/([a-f0-9]{64})\/prepare$/);
    const downloadMatch = pathname.match(/^\/api\/projects\/([a-f0-9]{64})\/download$/);

    if (request.method === "GET" && projectMatch) {
      const session = getSession(sessions, projectMatch[1]);
      if (!session) {
        sendJson(response, 404, { error: "La sesión no existe o ha caducado." });
        return;
      }
      sendJson(response, 200, {
        id: projectMatch[1],
        analysis: publicReport(session.analysis),
        can_prepare: canPrepareMigration(session),
        prepared: session.prepared,
        patches: session.patches,
        expires_at: session.expiresAt,
        upload: {
          extracted_files: session.extraction.extractedFiles,
          omitted_sensitive_or_generated_files: session.extraction.omittedFiles.length
        }
      });
      return;
    }

    if (request.method === "POST" && prepareMatch) {
      const session = getSession(sessions, prepareMatch[1]);
      if (!session) {
        sendJson(response, 404, { error: "La sesión no existe o ha caducado." });
        return;
      }
      if (session.prepared) {
        sendJson(response, 200, { prepared: true, migration: session.analysis.migration, patches: session.patches });
        return;
      }
      const route = getProjectTranslationRoute(session.analysis, session.targetPlatform);
      if (!route || !canPrepareMigration(session)) {
        sendJson(response, 409, {
          error: "No hay una ruta de preparación compatible con este proyecto. Las rutas activas son Discord.js → Matator y Python (discord.py / Pycord / Nextcord / Disnake) → Matator. Revisa los archivos y dependencias detectados."
        });
        return;
      }
      try {
        const migration = route.id === "python-discord-to-matador"
          ? await applyPythonDiscordToMatadorMigration(session.projectRoot, session.analysis)
          : await applyDiscordToMatadorMigration(session.projectRoot, session.analysis);
        session.analysis.migration = { ...session.analysis.migration, ...migration };
        session.patches = await buildPatches(session, migration);
        session.prepared = true;
        sendJson(response, 200, {
          prepared: true,
          migration: session.analysis.migration,
          patches: session.patches
        });
      } catch (error) {
        sendJson(response, 422, { error: error.message || "No se pudo preparar esta adaptación." });
      }
      return;
    }

    if (request.method === "GET" && downloadMatch) {
      const session = getSession(sessions, downloadMatch[1]);
      if (!session) {
        sendJson(response, 404, { error: "La sesión no existe o ha caducado." });
        return;
      }
      downloadProject(response, session);
      return;
    }

    if (request.method === "DELETE" && projectMatch) {
      const session = getSession(sessions, projectMatch[1]);
      if (!session) {
        sendJson(response, 404, { error: "La sesión no existe o ha caducado." });
        return;
      }
      await removeSession(projectMatch[1], session);
      sendJson(response, 200, { deleted: true });
      return;
    }

    if (request.method === "GET") {
      const assets = {
        "/": ["index.html", "text/html; charset=utf-8"],
        "/index.html": ["index.html", "text/html; charset=utf-8"],
        "/app.css": ["app.css", "text/css; charset=utf-8"],
        "/app.js": ["app.js", "text/javascript; charset=utf-8"]
      };
      const asset = assets[pathname];
      if (asset) {
        try {
          const body = await readFile(path.join(PUBLIC_DIR, asset[0]));
          response.writeHead(200, {
            "Content-Type": asset[1],
            "Cache-Control": "no-cache"
          });
          response.end(body);
        } catch {
          sendJson(response, 500, { error: "No se pudo cargar la interfaz web." });
        }
        return;
      }
    }

    sendJson(response, 404, { error: "No encontramos esa ruta." });
  });

  server.on("close", () => {
    clearInterval(cleanupTimer);
    for (const [id, session] of sessions) void removeSession(id, session);
  });
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "0.0.0.0";
  const server = createBridgeWebServer();
  server.listen(port, host, () => {
    process.stdout.write("Bixie Bridge web listening on " + host + ":" + port + "\n");
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
