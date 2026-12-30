import { access, readFile, stat } from "node:fs/promises";
import path from "node:path";

export function createDiagnosticReport({
  platform = "unknown", connected = null, servers = [], channels = [], queue = null,
  counters = {}, capabilities = [], commandSync = [], lastEvent = null, lastLog = null
} = {}) {
  const serverList = servers instanceof Map ? [...servers.values()] : Array.from(servers || []);
  const channelList = channels instanceof Map ? [...channels.values()] : Array.from(channels || []);
  const status = connected === true ? "connected" : connected === false ? "disconnected" : "unknown";
  return {
    generated_at: new Date().toISOString(), platform: String(platform),
    connection: { status, connected: connected === true },
    servers: { count: serverList.length, items: serverList.map(server => ({
      id: String(server?.id ?? ""), name: server?.name == null ? null : String(server.name)
    })) },
    channels: { count: channelList.length },
    command_sync: Array.from(commandSync || []).map(item => ({
      server_id: item.server_id == null ? null : String(item.server_id),
      status: item.status == null ? null : String(item.status),
      created: Number.isFinite(item.created) ? item.created : null,
      unchanged: Number.isFinite(item.unchanged) ? item.unchanged : null,
      attempts: Number.isFinite(item.attempts) ? item.attempts : null,
      updated_at: item.updated_at ?? null
    })),
    queue: queue && typeof queue.snapshot === "function" ? queue.snapshot() : queue,
    counters: { ...counters }, capabilities: Array.from(capabilities || []).map(String),
    last_event: lastEvent ? { name: String(lastEvent.name ?? lastEvent), at: lastEvent.at ?? null } : null,
    last_log: lastLog ? { at: lastLog.at ?? null, level: lastLog.level ?? null, event: lastLog.event ?? null } : null,
    security: { credentials_included: false }
  };
}

/** Offline checks only; this does not inspect a running bot or live Gateway. */
export async function diagnoseProject(projectPath = process.cwd()) {
  const root = path.resolve(projectPath); const checks = [];
  const add = (id, status, message) => checks.push({ id, status, message });
  let rootExists = false;
  try {
    rootExists = (await stat(root)).isDirectory();
    add("project_directory", rootExists ? "ok" : "error",
      rootExists ? "Project directory is accessible." : "Project path is not a directory.");
  } catch { add("project_directory", "error", "Project directory could not be accessed."); }
  if (rootExists) {
    let validManifest = false;
    try {
      await access(path.join(root, "package.json"));
      const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
      validManifest = true; add("package_json", "ok", "package.json is valid JSON.");
      const requiredNode = String(manifest.engines?.node ?? "");
      const match = requiredNode.match(/(?:>=|\^|~)?\s*(\d+)/);
      if (requiredNode && match && Number(match[1]) > Number(process.versions.node.split(".")[0])) {
        add("node_engine", "error", "Current Node.js version is below the project's declared engine.");
      } else add("node_engine", "ok", "Node.js " + process.versions.node + " is available.");
    } catch (error) {
      if (error?.code === "ENOENT") add("package_json", "info", "No package.json found; this may be a Python-only project.");
      else add("package_json", "error", "package.json could not be parsed.");
    }
    try { await access(path.join(root, "pyproject.toml")); validManifest = true; add("pyproject_toml", "ok", "Python project metadata is present."); }
    catch { add("pyproject_toml", "info", "No pyproject.toml found."); }
    if (!validManifest) add("project_manifest", "warning", "No valid package.json or pyproject.toml was found.");
  }
  const target = process.env.BIXIE_BRIDGE_TARGET;
  add("target_selection", target ? "ok" : "info", target
    ? "BIXIE_BRIDGE_TARGET is set to " + String(target) + "."
    : "No BIXIE_BRIDGE_TARGET is set in this CLI process.");
  const errors = checks.filter(item => item.status === "error").length;
  const warnings = checks.filter(item => item.status === "warning").length;
  return {
    generated_at: new Date().toISOString(), project_path: root,
    status: errors ? "issues_found" : warnings ? "warnings" : "ok",
    summary: { passed: checks.filter(item => item.status === "ok").length, warnings, errors },
    checks,
    limitations: [
      "This is an offline project check; it does not inspect a running process or Gateway.",
      "Credential values are never read or included in the report."
    ]
  };
}

export function formatDiagnosticReport(report) {
  const lines = ["Bixie Bridge diagnostics", "Project: " + report.project_path, "Status: " + report.status, ""];
  for (const check of report.checks || []) lines.push("[" + String(check.status).toUpperCase() + "] " + check.id + ": " + check.message);
  lines.push("", "Summary: " + report.summary.passed + " passed, " +
    report.summary.warnings + " warnings, " + report.summary.errors + " errors.");
  for (const note of report.limitations || []) lines.push("Note: " + note);
  return lines.join("\n");
}
