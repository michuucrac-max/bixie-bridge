#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeProject, formatAnalysisReport } from "./migrator/analyzer.js";
import { applyDiscordToMatadorMigration } from "./migrator/apply.js";
import { diagnoseProject, formatDiagnosticReport } from "./core/diagnostics.js";
import { installBridgeScaffold } from "./universal.js";

function parseArgs(args) {
  const options = { command: args[0] || "help", projectPath: process.cwd(), json: false, reportPath: null, language: "javascript", force: false };
  for (let index = 1; index < args.length; index += 1) {
    const value = args[index];
    if (value === "--from") options.from = args[++index];
    else if (value === "--to") options.to = args[++index];
    else if (value === "--json") options.json = true;
    else if (value === "--apply") options.apply = true;
    else if (value === "--report") options.reportPath = args[++index];
    else if (value === "--language") options.language = args[++index];
    else if (value === "--force") options.force = true;
    else if (!value.startsWith("-")) options.projectPath = value;
    else throw new TypeError("Unknown option: " + value);
  }
  return options;
}

function printHelp() {
  process.stdout.write([
    "Bixie Bridge",
    "",
    "Commands:",
    "  bixie-bridge install [project] [--from platform] [--to platform] [--language javascript|python|both] [--force]",
    "  bixie-bridge inspect [project] [--json] [--report file]",
    "  bixie-bridge doctor [project] [--json] [--report file]",
    "  bixie-bridge migrate --from discord|matador --to discord|matador [project] [--apply] [--json] [--report file]",
    "",
    "install creates a separate config manifest and bridge entry file without overwriting existing files.",
    "Without --apply, migrate runs a read-only compatibility preflight.",
    "doctor runs offline project checks; it cannot inspect a running bot or Gateway.",
    "With --apply, the first supported Discord.js -> Matator preparation is applied",
    "after backing up all changed source files and package.json.",
    ""
  ].join("\n"));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.command === "help" || options.command === "--help" || options.command === "-h") {
    printHelp();
    return;
  }
  if (!["install", "inspect", "migrate", "doctor"].includes(options.command)) {
    throw new TypeError("Unknown command: " + options.command);
  }

  if (options.command === "install") {
    const result = await installBridgeScaffold(options.projectPath, {
      language: options.language,
      sourcePlatform: options.from || "discord",
      targetPlatform: options.to || "matador",
      force: options.force
    });
    process.stdout.write("Bixie Bridge scaffold ready in " + result.project + "\n");
    for (const file of result.created) process.stdout.write("  created " + file + "\n");
    for (const file of result.skipped) process.stdout.write("  kept existing " + file + "\n");
    process.stdout.write("Connect the generated entry file by passing native source/target drivers to createBridge().\n");
    return;
  }

  if (options.apply && options.command !== "migrate") {
    throw new TypeError("--apply can only be used with the migrate command.");
  }

  if (options.command === "migrate") {
    if (!["discord", "matador"].includes(options.from) || !["discord", "matador"].includes(options.to)) {
      throw new TypeError("migrate requires --from and --to, each set to discord or matador.");
    }
    if (options.from === options.to) throw new TypeError("Source and target platforms must be different.");
  }

  if (options.command === "doctor") {
    const report = await diagnoseProject(options.projectPath);
    if (options.reportPath) {
      const destination = path.resolve(options.reportPath);
      await writeFile(destination, JSON.stringify(report, null, 2) + "\n", { flag: "w" });
      process.stderr.write("Report written to " + destination + "\n");
    }
    process.stdout.write(options.json ? JSON.stringify(report, null, 2) + "\n" : formatDiagnosticReport(report) + "\n");
    if (report.summary.errors) process.exitCode = 1;
    return;
  }

  const report = await analyzeProject(options.projectPath, {
    targetPlatform: options.command === "migrate" ? options.to : null
  });
  if (options.command === "migrate" && report.source_platform !== "unknown" &&
      report.source_platform !== "mixed" && report.source_platform !== options.from) {
    report.recommendations.unshift(
      "The requested source platform (" + options.from + ") differs from the detected SDK (" +
      report.source_platform + "). Verify the direction before proceeding."
    );
  }
  if (options.command === "migrate" && report.source_platform === "unknown") {
    report.recommendations.unshift("The requested source is " + options.from + ", but no matching SDK was identified in this project.");
  }

  if (options.apply) {
    const application = await applyDiscordToMatadorMigration(options.projectPath, report);
    report.migration = { ...report.migration, ...application };
    report.recommendations.push(
      "Run npm install or your package manager to refresh the lockfile, then review the migration report and test against a disposable Matator server."
    );
  }

  if (options.reportPath) {
    const destination = path.resolve(options.reportPath);
    await writeFile(destination, JSON.stringify(report, null, 2) + "\n", { flag: "w" });
    process.stderr.write("Report written to " + destination + "\n");
  }

  process.stdout.write(options.json
    ? JSON.stringify(report, null, 2) + "\n"
    : formatAnalysisReport(report) + "\n");
}

main().catch(error => {
  process.stderr.write("Bixie Bridge: " + (error?.message || String(error)) + "\n");
  process.exitCode = 1;
});
