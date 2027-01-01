import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyzeProject } from "../src/migrator/analyzer.js";
import { applyDiscordToMatadorMigration } from "../src/migrator/apply.js";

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
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("analyzer recognises major Discord SDKs across languages without claiming runtime support", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-frameworks-"));
  try {
    await writeFile(path.join(root, "pyproject.toml"), [
      "[project]",
      "dependencies = [\"py-cord>=2.0\", \"hikari>=2.0\"]"
    ].join("\n"));
    await writeFile(path.join(root, "bot.py"), [
      "import discord",
      "import nextcord",
      "import hikari"
    ].join("\n"));
    await writeFile(path.join(root, "Main.java"), "import net.dv8tion.jda.api.JDA;\n");
    await writeFile(path.join(root, "bot.go"), 'import "github.com/bwmarrin/discordgo"\n');
    await writeFile(path.join(root, "main.rs"), "use serenity::prelude::*;\n");

    const report = await analyzeProject(root);
    const ids = report.detected_frameworks.map(item => item.id);
    assert.equal(report.source_platform, "discord");
    assert.ok(ids.includes("py-cord"));
    assert.ok(ids.includes("nextcord"));
    assert.ok(ids.includes("hikari"));
    assert.ok(ids.includes("JDA"));
    assert.ok(ids.includes("DiscordGo"));
    assert.ok(ids.includes("Serenity"));
    assert.equal(report.detected_frameworks.find(item => item.id === "py-cord")?.runtime, "partial");
    assert.ok(report.detected_frameworks
      .filter(item => ["hikari", "JDA", "DiscordGo", "Serenity"].includes(item.id))
      .every(item => item.runtime === "planned"));
    assert.equal(
      report.framework_summary.preflight_only,
      report.detected_frameworks.filter(item => item.runtime !== "partial").length
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("ambiguous discord imports are reported without guessing the Python distribution", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-discord-import-"));
  try {
    await writeFile(path.join(root, "bot.py"), "import discord\n");
    const report = await analyzeProject(root);
    assert.ok(report.detected_frameworks.some(item =>
      item.id === "discord-python-unknown" && item.runtime === "partial"
    ));
    assert.equal(report.detected_sdks.discord_py, true);
    assert.equal(report.detected_sdks.discord_js, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("analyzer recognises the Bridge sample ZIP as a static HTML/CSS/JavaScript website", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-static-web-"));
  try {
    await writeFile(path.join(root, "index.html"), "<!doctype html><html><head><link rel='stylesheet' href='style.css'></head><body><script src='script.js'></script></body></html>");
    await writeFile(path.join(root, "style.css"), "body { color: #fff; }");
    await writeFile(path.join(root, "script.js"), 'document.querySelector("body");');
    const report = await analyzeProject(root, { targetPlatform: "matador" });
    assert.equal(report.source_platform, "web");
    assert.equal(report.project.kind, "static_web");
    assert.deepEqual(report.detected_file_types, { HTML: 1, CSS: 1, JavaScript: 1 });
    assert.equal(report.scanned.source_files, 3);
    assert.ok(report.recommendations.some(item => /Static website detected/.test(item)));
    assert.equal(report.migration.source_modified, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("analyzer detects a Matator Python project", async () => {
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

test("apply creates a backup and rewrites only supported Discord.js imports", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-apply-"));
  try {
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "sample-bot",
      dependencies: { "discord.js": "^14.0.0", "@discordjs/builders": "^1.0.0", dotenv: "^16.0.0" },
      devDependencies: { vitest: "^2.0.0" }
    }, null, 2));
    const source = [
      'import { Client, GatewayIntentBits } from "discord.js";',
      'import { SlashCommandBuilder } from "discord.js/builders";',
      'import { SlashCommandBuilder as ExternalBuilder } from "@discordjs/builders";',
      'const lazy = await import("discord.js");',
      'const sdk = require("discord.js");',
      'import "discord.js";',
      'const note = "discord.js is mentioned in this string";'
    ].join("\n");
    await writeFile(path.join(root, "src", "index.js"), source);

    const report = await analyzeProject(root, { targetPlatform: "matador" });
    const applied = await applyDiscordToMatadorMigration(root, report);
    const changed = await readFile(path.join(root, "src", "index.js"), "utf8");
    const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    const backupFile = path.join(root, applied.backup_directory, "src", "index.js");
    const originalBackup = await readFile(backupFile, "utf8");

    assert.equal(applied.status, "prepared");
    assert.equal(applied.import_specifiers_rewritten, 6);
    assert.match(changed, /from "bixie-bridge\/discord"/);
    assert.match(changed, /from "bixie-bridge\/builders"/);
    assert.equal((changed.match(/from "bixie-bridge\/builders"/g) || []).length, 2);
    assert.match(changed, /import\("bixie-bridge\/discord"\)/);
    assert.match(changed, /require\("bixie-bridge\/discord"\)/);
    assert.match(changed, /import "bixie-bridge\/discord";/);
    assert.match(changed, /"discord\.js is mentioned in this string"/);
    assert.equal(manifest.dependencies["bixie-bridge"], "github:michuucrac-max/bixie-bridge#main");
    assert.equal(Object.hasOwn(manifest.dependencies, "discord.js"), false);
    assert.equal(Object.hasOwn(manifest.dependencies, "@discordjs/builders"), false);
    assert.equal(manifest.dependencies.dotenv, "^16.0.0");
    assert.equal(originalBackup, source);
    assert.equal(applied.env_example_created, true);
    await access(path.join(root, ".env.bridge.example"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("apply refuses unsupported migration directions without changing files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-apply-reject-"));
  try {
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "sample",
      dependencies: { "discord.js": "^14.0.0" }
    }));
    const report = await analyzeProject(root, { targetPlatform: "discord" });
    await assert.rejects(
      applyDiscordToMatadorMigration(root, report),
      /supports only Discord -> Matator/
    );
    const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    assert.equal(manifest.dependencies["discord.js"], "^14.0.0");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("apply refuses projects without a supported import and leaves manifest intact", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-apply-noimports-"));
  try {
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "sample",
      dependencies: { "discord.js": "^14.0.0" }
    }));
    await writeFile(path.join(root, "index.js"), 'console.log("no sdk imported");');
    const report = await analyzeProject(root, { targetPlatform: "matador" });
    await assert.rejects(
      applyDiscordToMatadorMigration(root, report),
      /No supported discord.js/
    );
    const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    assert.equal(manifest.dependencies["discord.js"], "^14.0.0");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("analyzer detects member, moderation, reaction, thread, invite, poll and automod features", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "bridge-feature-scan-"));
  try {
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "feature-bot",
      dependencies: { "discord.js": "^14.0.0" }
    }));
    await writeFile(path.join(root, "index.js"), [
      'client.on("guildMemberAdd", member => member.roles.add(role));',
      'client.on("messageReactionAdd", reaction => reaction.message);',
      'channel.threads.create({ name: "help" });',
      'guild.invites.fetch();',
      'message.react("thumb");',
      'guild.bans.fetch();',
      'const poll = new PollBuilder();',
      'client.on("autoModerationActionExecution", handler);'
    ].join("\n"));
    const report = await analyzeProject(root);
    const ids = report.features.map(feature => feature.id);
    for (const id of ["members", "moderation", "reactions", "threads", "invites", "polls", "automod"]) {
      assert.ok(ids.includes(id), "missing feature: " + id);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
