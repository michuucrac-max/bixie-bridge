import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyzeProject, formatAnalysisReport } from "../src/migrator/analyzer.js";

test("analyzer identifies a Discord.js project and classifies common features", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-scan-"));
  try {
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "sample-bot",
      dependencies: { "discord.js": "^14.0.0" }
    }));
    await writeFile(path.join(root, "index.js"), [
      'import { Client, EmbedBuilder } from "discord.js";',
      'client.on("messageCreate", message => message.channel.send("hello"));',
      "const embed = new EmbedBuilder().setDescription('hi');",
      "joinVoiceChannel();"
    ].join("\n"));
    await mkdir(path.join(root, "node_modules"));
    await writeFile(path.join(root, "node_modules", "ignored.js"), 'client.on("messageCreate", x => x);');

    const report = await analyzeProject(root, { targetPlatform: "matador" });
    assert.equal(report.source_platform, "discord");
    assert.equal(report.target_platform, "matador");
    assert.ok(report.features.some(feature => feature.id === "messages"));
    assert.ok(report.features.some(feature => feature.id === "embeds"));
    assert.ok(report.features.some(feature => feature.id === "voice" && feature.compatibility === "unsupported"));
    assert.equal(report.scanned.files.includes("node_modules/ignored.js"), false);
    assert.equal(report.migration.source_modified, false);
    assert.match(formatAnalysisReport(report), /No project files were changed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("analyzer detects a Matador Python project", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-scan-py-"));
  try {
    await writeFile(path.join(root, "pyproject.toml"), '[project]\ndependencies = ["matador-chat>=0.5"]\n');
    await writeFile(path.join(root, "bot.py"), [
      "from matador import Bot",
      "bot = Bot('token')",
      '@bot.on("READY")',
      '@bot.command("ping", "Check bot")'
    ].join("\n"));
    const report = await analyzeProject(root);
    assert.equal(report.source_platform, "matador");
    assert.equal(report.detected_sdks.matador, true);
    assert.ok(report.features.some(feature => feature.id === "interactions"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
