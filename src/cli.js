#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeProject, formatAnalysisReport } from "./migrator/analyzer.js";

function parseArgs(args) {
  const options = { command: args[0] || "help", projectPath: process.cwd(), json: false, reportPath: null };
  for (let index = 1; index < args.length; index += 1) {
    const value = args[index];
    if (value === "--from") options.from = args[++index];
    else if (value === "--to") options.to = args[++index];
    else if (value === "--json") options.json = true;
    else if (value === "--report") options.reportPath = args[++index];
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
    "  bixie-bridge inspect [project] [--json] [--report file]",
    "  bixie-bridge migrate --from discord|matador --to discord|matador [project] [--json] [--report file]",
    "",
    "The migrate command currently runs a read-only compatibility preflight.",
    "It does not rewrite or execute your bot source code.",
    ""
  ].join("\n"));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.command === "help" || options.command === "--help" || options.command === "-h") {
    printHelp();
    return;
  }
  if (!["inspect", "migrate"].includes(options.command)) {
    throw new TypeError("Unknown command: " + options.command);
  }

  if (options.command === "migrate") {
    if (!["discord", "matador"].includes(options.from) || !["discord", "matador"].includes(options.to)) {
      throw new TypeError("migrate requires --from and --to, each set to discord or matador.");
    }
    if (options.from === options.to) throw new TypeError("Source and target platforms must be different.");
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
