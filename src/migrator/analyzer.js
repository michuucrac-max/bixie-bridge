import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { detectFrameworks } from "./frameworks.js";

const SKIP_DIRS = new Set([
  ".git", ".hg", ".svn", "node_modules", "vendor", "dist", "build", ".bixie-bridge-backups",
  "coverage", ".next", ".nuxt", ".cache", "__pycache__", ".venv", "venv",
  ".tox", ".mypy_cache", ".pytest_cache"
]);
const SOURCE_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".py", ".java", ".kt", ".cs", ".go", ".rs", ".php", ".lua", ".html", ".htm", ".css", ".json"]);
const MAX_SOURCE_BYTES = 1024 * 1024;

const FEATURE_RULES = [
  {
    id: "messages",
    label: "Message sending and message events",
    compatibility: "partial",
    pattern: /(?:messageCreate|MESSAGE_CREATE|\.send\s*\(|\.reply\s*\(|messages\.create)/g,
    note: "Text messages have a common representation; platform-specific message objects and limits need a driver mapping."
  },
  {
    id: "embeds",
    label: "Embeds and cards",
    compatibility: "partial",
    pattern: /(?:EmbedBuilder|embeds\s*:|\.addFields\s*\(|\.setDescription\s*\(|cards\s*:)/g,
    note: "Simple titles, descriptions, colours and fields can be converted. Media, metadata and advanced layout may be lost."
  },
  {
    id: "channels",
    label: "Channels and categories",
    compatibility: "partial",
    pattern: /(?:channels\.create|channels\.fetch|ChannelType|channelCreate|channelUpdate|channelDelete)/g,
    note: "Basic channel kinds can be mapped. Parent ordering, overwrites and platform-only settings need review."
  },
  {
    id: "roles",
    label: "Roles and role assignments",
    compatibility: "partial",
    pattern: /(?:roles\.create|roles\.add|roles\.remove|RoleManager|roleCreate|roleUpdate|roleDelete)/g,
    note: "Basic role data can be mapped; hierarchy, assignment rules and permissions must be checked on the destination."
  },
  {
    id: "interactions",
    label: "Slash commands and interactions",
    compatibility: "review",
    pattern: /(?:SlashCommandBuilder|ChatInputCommandInteraction|interactionCreate|\.deferReply\s*\(|\.followUp\s*\(|@bot\.command|\.command\s*\()/g,
    note: "Command registration and interaction response lifecycles differ between platforms and require an explicit adapter."
  },
  {
    id: "components",
    label: "Buttons, menus and interactive components",
    compatibility: "review",
    pattern: /(?:ButtonBuilder|ActionRowBuilder|StringSelectMenuBuilder|ModalBuilder|customId|custom_id|component)/g,
    note: "Component layouts and interaction IDs are platform-specific; detected usage must be reviewed."
  },
  {
    id: "permissions",
    label: "Permission checks and overwrites",
    compatibility: "review",
    pattern: /(?:PermissionFlagsBits|PermissionsBitField|permissionOverwrites|permission_overwrites|hasPermission|permissions\s*[:=])/g,
    note: "Permission names and bit positions are not interchangeable. The permission translator reports unknown capabilities."
  },
  {
    id: "voice",
    label: "Voice, audio and stage features",
    compatibility: "unsupported",
    pattern: /(?:@discordjs\/voice|VoiceConnection|joinVoiceChannel|voiceStateUpdate|voice_states|\.play\s*\()/g,
    note: "No general cross-platform voice runtime is implemented. These features cannot be migrated automatically."
  },
  {
    id: "webhooks",
    label: "Webhooks and external integrations",
    compatibility: "unsupported",
    pattern: /(?:WebhookClient|\.fetchWebhooks\s*\(|\.createWebhook\s*\(|webhook_id|webhooks\s*\()/g,
    note: "Webhook identity, signing and permissions require a destination-specific implementation."
  },
  {
    id: "scheduled-events",
    label: "Scheduled events and automations",
    compatibility: "review",
    pattern: /(?:GuildScheduledEvent|ScheduledEvent|scheduled_event|schedule_event)/g,
    note: "Scheduling semantics and event capabilities vary by platform."
  }
  {
    id: "members",
    label: "Member events and member management",
    compatibility: "review",
    pattern: /(?:guildMemberAdd|guildMemberUpdate|guildMemberRemove|members\\.fetch|members\\.cache|member\\.roles\\.(?:add|remove)|member\\.(?:kick|ban|timeout))/g,
    note: "Member cache objects, role state and member lifecycle events need explicit identity and event mapping."
  },
  {
    id: "moderation",
    label: "Moderation actions and bans",
    compatibility: "review",
    pattern: /(?:guild\\.bans\\.(?:fetch|create|remove)|moderation\\.action|autoModeration|setTimeout\\s*\\(|\\.timeout\\s*\\(|\\.kick\\s*\\(|\\.ban\\s*\\()/g,
    note: "Moderation APIs, audit reasons, permission checks and duration rules differ between platforms."
  },
  {
    id: "reactions",
    label: "Message reactions",
    compatibility: "review",
    pattern: /(?:messageReactionAdd|messageReactionRemove|reaction\\.users|reactions\\.cache|\\.react\\s*\\()/g,
    note: "Reaction events and emoji identity need destination-specific event and permission handling."
  },
  {
    id: "threads",
    label: "Threads and forum posts",
    compatibility: "review",
    pattern: /(?:threads\\.create|threadCreate|threadUpdate|ThreadChannel|startThread\\s*\\(|isThread\\s*\\()/g,
    note: "Thread lifecycle, forum posts, archive state and parent-channel behavior are not automatically preserved."
  },
  {
    id: "invites",
    label: "Invites and join tracking",
    compatibility: "review",
    pattern: /(?:inviteCreate|inviteDelete|invites\\.create|invites\\.fetch|guild\\.invites)/g,
    note: "Invite codes, expiry, usage counters and attribution require a destination-specific adapter."
  },
  {
    id: "stickers-emojis",
    label: "Custom emojis and stickers",
    compatibility: "unsupported",
    pattern: /(?:emojis\\.create|emojis\\.cache|stickers\\.create|stickers\\.fetch|stickerCreate|emojiCreate|setEmoji\\s*\\()/g,
    note: "Custom media upload, animation formats, naming limits and server capacity are platform-specific."
  },
  {
    id: "polls",
    label: "Polls and poll responses",
    compatibility: "unsupported",
    pattern: /(?:PollBuilder|polls\\.create|pollVoteAdd|poll\\s*:\\s*\\{|\.poll\\b)/g,
    note: "Poll question, answer limits, duration and vote privacy do not have a verified common runtime."
  },
  {
    id: "audit-logs",
    label: "Audit logs and server activity",
    compatibility: "review",
    pattern: /(?:fetchAuditLogs|auditLogs\\.fetch|AuditLogEvent|audit_log_entry)/g,
    note: "Audit-log availability, event coverage and reason fields vary by platform and permission."
  },
  {
    id: "automod",
    label: "Auto moderation and rule triggers",
    compatibility: "unsupported",
    pattern: /(?:AutoModerationRule|autoModerationActionExecution|auto_moderation_rule|automod\\.create)/g,
    note: "Automated moderation rule evaluation and trigger actions require a native destination implementation."
  }
];

function countMatches(source, expression) {
  expression.lastIndex = 0;
  return [...source.matchAll(expression)].length;
}

async function readManifestTexts(root, packageJson, pyproject) {
  const values = {
    node: packageJson ? JSON.stringify(packageJson) : "",
    python: pyproject || ""
  };
  const names = [
    "requirements.txt", "requirements-dev.txt", "setup.cfg", "setup.py",
    "pom.xml", "build.gradle", "build.gradle.kts", "Cargo.toml", "go.mod",
    "composer.json"
  ];
  try {
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".csproj")) names.push(entry.name);
    }
  } catch {}
  for (const name of names) {
    try {
      const value = await readFile(path.join(root, name), "utf8");
      if (["requirements.txt", "requirements-dev.txt", "setup.cfg", "setup.py"].includes(name)) {
        values.python += "\n" + value;
      } else {
        values.other = (values.other || "") + "\n" + value;
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return values;
}

async function walk(directory, files) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) await walk(absolute, files);
      continue;
    }
    if (!entry.isFile() || !SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
    files.push(absolute);
  }
}

function detectPlatforms(sources, packageJson, pyproject, frameworks = [], relativeFiles = []) {
  const text = sources.join("\n");
  const dependencies = {
    ...(packageJson?.dependencies || {}),
    ...(packageJson?.devDependencies || {}),
    ...(packageJson?.optionalDependencies || {})
  };
  const dependencyNames = Object.keys(dependencies);
  const extensions = relativeFiles.map(file => path.extname(file).toLowerCase());
  const hasHtml = extensions.some(extension => [".html", ".htm"].includes(extension));
  const hasBrowserAssets = extensions.some(extension =>
    [".css", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"].includes(extension)
  ) || /<(?:script|style)\b/i.test(text);
  const hasStaticWeb = hasHtml && hasBrowserAssets;
  const hasDiscordJs = frameworks.some(item => item.id === "discord.js");
  const hasDiscordPy = frameworks.some(item => [
    "discord.py", "py-cord", "nextcord", "disnake", "hikari",
    "interactions.py", "discord-python-unknown"
  ].includes(item.id));
  const hasDiscord = frameworks.length > 0 || hasDiscordJs || hasDiscordPy;
  const hasMatador = /(?:from\s+matador\s+import|import\s+matador\b|matador-chat)/.test(text)
    || /matador-chat/.test(pyproject || "");
  const found = [];
  if (hasDiscord) found.push("discord");
  if (hasMatador) found.push("matador");
  if (hasStaticWeb) found.push("web");
  return {
    source_platform: found.length === 1 ? found[0] : found.length > 1 ? "mixed" : "unknown",
    static_web: hasStaticWeb,
    detected_sdks: {
      discord_js: hasDiscordJs,
      discord_py: hasDiscordPy,
      matador: hasMatador,
      discord_frameworks: frameworks.map(item => item.id)
    },
    dependencies: {
      package_json: dependencyNames,
      python_matador_dependency: /matador-chat/.test(pyproject || "")
    }
  };
}

/** Read-only source scanner. It does not execute or modify the inspected project. */
export async function analyzeProject(projectPath = process.cwd(), { targetPlatform = null } = {}) {
  const root = path.resolve(projectPath);
  const sourceFiles = [];
  await walk(root, sourceFiles);

  const sourceContents = [];
  const relativeFiles = [];
  let skippedLargeFiles = 0;

  for (const file of sourceFiles) {
    const content = await readFile(file);
    if (content.byteLength > MAX_SOURCE_BYTES) {
      skippedLargeFiles += 1;
      continue;
    }
    sourceContents.push(content.toString("utf8"));
    relativeFiles.push(path.relative(root, file).split(path.sep).join("/"));
  }

  let packageJson = null;
  let pyproject = "";
  try {
    packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  try {
    pyproject = await readFile(path.join(root, "pyproject.toml"), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const manifests = await readManifestTexts(root, packageJson, pyproject);
  const frameworks = detectFrameworks(sourceContents, manifests);
  const detected = detectPlatforms(sourceContents, packageJson, pyproject, frameworks, relativeFiles);
  const detectedFileTypes = {};
  const fileTypeLabels = {
    ".html": "HTML", ".htm": "HTML", ".css": "CSS",
    ".js": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
    ".jsx": "JSX", ".ts": "TypeScript", ".tsx": "TSX", ".json": "JSON",
    ".py": "Python", ".java": "Java", ".kt": "Kotlin", ".cs": "C#",
    ".go": "Go", ".rs": "Rust", ".php": "PHP", ".lua": "Lua"
  };
  for (const relativeFile of relativeFiles) {
    const label = fileTypeLabels[path.extname(relativeFile).toLowerCase()];
    if (label) detectedFileTypes[label] = (detectedFileTypes[label] || 0) + 1;
  }
  const features = [];
  for (const rule of FEATURE_RULES) {
    const occurrences = sourceContents.reduce((sum, source) => sum + countMatches(source, rule.pattern), 0);
    if (occurrences) {
      features.push({
        id: rule.id,
        label: rule.label,
        occurrences,
        compatibility: rule.compatibility,
        note: rule.note
      });
    }
  }

  const recommendations = [];
  if (detected.source_platform === "web") {
    recommendations.push("Static website detected (HTML/CSS/JavaScript). Matator is a bot platform, so this project can be diagnosed but not converted into a Matator bot.");
  } else if (detected.source_platform === "unknown") {
    recommendations.push("No supported platform SDK or static web entry point was detected. Check the project files and dependency manifests.");
  } else if (detected.source_platform === "mixed") {
    recommendations.push("Both platform SDKs are present. Identify which runtime is the migration source before changing dependencies.");
  }
  if (features.some(feature => feature.compatibility === "unsupported")) {
    recommendations.push("Resolve unsupported platform-specific features before attempting a live migration.");
  }
  if (features.some(feature => feature.compatibility === "review")) {
    recommendations.push("Review commands, components and permissions; these need platform-specific mappings.");
  }
  if (features.some(feature => feature.id === "messages")) {
    recommendations.push("Start with message events and text delivery, then add resource and command adapters.");
  }
  if (targetPlatform && !["discord", "matador"].includes(targetPlatform)) {
    throw new TypeError("targetPlatform must be 'discord' or 'matador'.");
  }

  return {
    schema_version: 1,
    project: {
      root,
      name: packageJson?.name || path.basename(root),
      version: packageJson?.version || null,
      kind: detected.source_platform === "web" ? "static_web" :
        detected.source_platform === "discord" ? "discord_bot" :
          detected.source_platform === "matador" ? "matator_bot" :
            detected.source_platform === "mixed" ? "mixed_project" : "unclassified_code"
    },
    detected_file_types: detectedFileTypes,
    scanned: {
      source_files: relativeFiles.length,
      skipped_large_files: skippedLargeFiles,
      files: relativeFiles
    },
    ...detected,
    detected_frameworks: frameworks,
    framework_summary: {
      detected: frameworks.length,
      with_partial_runtime: frameworks.filter(item => item.runtime === "partial").length,
      preflight_only: frameworks.filter(item => item.runtime !== "partial").length
    },
    target_platform: targetPlatform,
    features,
    summary: {
      detected_features: features.length,
      portable_or_partial: features.filter(feature => feature.compatibility === "partial").length,
      needs_review: features.filter(feature => feature.compatibility === "review").length,
      currently_unsupported: features.filter(feature => feature.compatibility === "unsupported").length
    },
    migration: {
      status: "preflight_only",
      source_modified: false,
      automatic_rewrite_available: false,
      note: "This report is a compatibility assessment, not a completed migration. Bridge will not rewrite or execute project files."
    },
    recommendations
  };
}

export function formatAnalysisReport(report) {
  const lines = [
    "BIXIE BRIDGE · MIGRATION PREFLIGHT",
    "",
    "Project: " + report.project.name,
    "Project type: " + (report.project.kind || "unclassified_code"),
    "Source: " + report.source_platform,
    "Files by type: " + Object.entries(report.detected_file_types || {}).map(([type, count]) => type + "=" + count).join(", "),
    "Frameworks: " + (report.detected_frameworks?.map(item => item.name).join(", ") || "none identified"),
    "Target: " + (report.target_platform || "not selected"),
    "Files scanned: " + report.scanned.source_files,
    ""
  ];
  if (!report.features.length) {
    lines.push("No known platform features were detected.");
  } else {
    lines.push("Detected capabilities:");
    for (const feature of report.features) {
      lines.push("- " + feature.label + ": " + feature.occurrences + " occurrence(s) [" + feature.compatibility + "]");
      lines.push("  " + feature.note);
    }
  }
  lines.push(
    "",
    "Summary: " + report.summary.portable_or_partial + " partial, " +
      report.summary.needs_review + " review, " +
      report.summary.currently_unsupported + " unsupported.",
    "",
    report.migration?.source_modified
      ? "Migration preparation was applied. Review the changes and run your package manager."
      : "No project files were changed. This is a preflight report, not an automatic migration."
  );
  if (report.migration?.backup_directory) {
    lines.push("Backup: " + report.migration.backup_directory);
  }
  if (report.migration?.source_files_rewritten?.length) {
    lines.push("Rewritten files: " + report.migration.source_files_rewritten.join(", "));
  }
  if (report.recommendations.length) {
    lines.push("", "Recommendations:");
    for (const recommendation of report.recommendations) lines.push("- " + recommendation);
  }
  return lines.join("\n");
}
