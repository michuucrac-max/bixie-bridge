/**
 * Static catalogue of source SDKs recognised by the migration preflight.
 * Detection is not a promise of runtime compatibility.
 */
const FRAMEWORKS = [
  { id: "discord.js", name: "discord.js", language: "JavaScript / TypeScript", packages: ["discord.js", "@discordjs/builders"], source: /(?:@discordjs\\/builders|from\s*["']discord\.js(?:\/[^"']*)?["']|require\s*\(\s*["']discord\.js(?:\/[^"']*)?["']\s*\)|import\s*\(\s*["']discord\.js(?:\/[^"']*)?["']\s*\))/, runtime: "partial", note: "Bridge has an initial discord.js-shaped JavaScript facade; API coverage is limited." },
  { id: "eris", name: "Eris", language: "JavaScript", packages: ["eris"], source: /(?:from\s*["']eris["']|require\s*\(\s*["']eris["']\s*\))/, runtime: "planned", note: "Recognised for preflight only; an Eris facade is not implemented." },
  { id: "discordeno", name: "Discordeno", language: "TypeScript", packages: ["discordeno"], source: /(?:from\s*["']@?discordeno(?:\/[^"']*)?["']|require\s*\(\s*["']@?discordeno(?:\/[^"']*)?["']\s*\))/, runtime: "planned", note: "Recognised for preflight only; a Discordeno facade is not implemented." },
  { id: "discord.py", name: "discord.py", language: "Python", packages: ["discord.py"], source: /(?:^|\n)\s*(?:from\s+discord(?:\.[\w.]+)?\s+import|import\s+discord\b)/m, runtime: "partial", note: "Bridge provides an initial Python facade for Client, prefix commands, message events and simple embeds; most discord.py APIs remain unsupported." },
  { id: "py-cord", name: "Pycord", language: "Python", packages: ["py-cord", "py_cord"], source: /(?:^|\n)\s*(?:from\s+discord(?:\.[\w.]+)?\s+import|import\s+discord\b)/m, runtime: "partial", note: "Bridge provides an initial shared Python facade for basic Client, prefix commands, message events and simple embeds; Pycord-specific APIs remain unsupported." },
  { id: "nextcord", name: "Nextcord", language: "Python", packages: ["nextcord"], source: /(?:^|\n)\s*(?:from\s+nextcord(?:\.[\w.]+)?\s+import|import\s+nextcord\b)/m, runtime: "partial", note: "A partial Nextcord import facade reuses the tested discord.py-shaped Matador surface; Nextcord-only APIs are not implemented." },
  { id: "disnake", name: "Disnake", language: "Python", packages: ["disnake"], source: /(?:^|\n)\s*(?:from\s+disnake(?:\.[\w.]+)?\s+import|import\s+disnake\b)/m, runtime: "partial", note: "A partial Disnake import facade reuses the tested discord.py-shaped Matador surface; Disnake-only APIs are not implemented." },
  { id: "hikari", name: "Hikari", language: "Python", packages: ["hikari"], source: /(?:^|\n)\s*(?:from\s+hikari(?:\.[\w.]+)?\s+import|import\s+hikari\b)/m, runtime: "planned", note: "Hikari has a different event and command model and needs a dedicated facade." },
  { id: "interactions.py", name: "Interactions.py", language: "Python", packages: ["discord-py-interactions", "interactions.py"], source: /(?:^|\n)\s*(?:from\s+interactions(?:\.[\w.]+)?\s+import|import\s+interactions\b)/m, runtime: "planned", note: "Recognised for preflight only; an Interactions.py facade is not implemented." },
  { id: "JDA", name: "JDA", language: "Java / Kotlin", packages: ["net.dv8tion:jda"], source: /(?:import\s+net\.dv8tion\.jda\.|net\.dv8tion:jda)/, runtime: "planned", note: "Recognised for preflight only; a JVM runtime is not implemented." },
  { id: "Discord4J", name: "Discord4J", language: "Java / Kotlin", packages: ["com.discord4j:discord4j-core", "discord4j-core"], source: /(?:import\s+discord4j\.|com\.discord4j:discord4j-core)/, runtime: "planned", note: "Recognised for preflight only; a JVM runtime is not implemented." },
  { id: "Discord.Net", name: "Discord.Net", language: "C#", packages: ["discord.net", "discord.net.websocket", "discord.net.commands"], source: /(?:using\s+Discord(?:\.[A-Za-z0-9_.]+)?\s*;|PackageReference\s+Include=["']Discord\.Net)/, runtime: "planned", note: "Recognised for preflight only; a .NET runtime is not implemented." },
  { id: "DSharpPlus", name: "DSharpPlus", language: "C#", packages: ["dsharpplus"], source: /(?:using\s+DSharpPlus(?:\.[A-Za-z0-9_.]+)?\s*;|PackageReference\s+Include=["']DSharpPlus)/, runtime: "planned", note: "Recognised for preflight only; a DSharpPlus runtime is not implemented." },
  { id: "DiscordGo", name: "DiscordGo", language: "Go", packages: ["github.com/bwmarrin/discordgo"], source: /(?:github\.com\/bwmarrin\/discordgo|discordgo\.New\s*\()/, runtime: "planned", note: "Recognised for preflight only; a Go runtime is not implemented." },
  { id: "Serenity", name: "Serenity", language: "Rust", packages: ["serenity"], source: /(?:use\s+serenity::|serenity\s*=\s*\{?\s*version)/, runtime: "planned", note: "Recognised for preflight only; a Serenity runtime is not implemented." },
  { id: "Twilight", name: "Twilight", language: "Rust", packages: ["twilight-gateway", "twilight-http", "twilight-model"], source: /(?:use\s+twilight_|twilight-(?:gateway|http|model))/, runtime: "planned", note: "Recognised for preflight only; a Twilight runtime is not implemented." },
  { id: "DiscordPHP", name: "DiscordPHP", language: "PHP", packages: ["team-reflex/discord-php"], source: /(?:Discord\\Discord|team-reflex\/discord-php)/, runtime: "planned", note: "Recognised for preflight only; a PHP runtime is not implemented." },
  { id: "Discordia", name: "Discordia", language: "Lua", packages: ["SinisterRectus/Discordia", "discordia"], source: /(?:discordia\.Client|require\s*\(?\s*["']discordia["'])/, runtime: "planned", note: "Recognised for preflight only; a Lua runtime is not implemented." }
];

function packagePresent(packageNames, haystack) {
  const normalized = String(haystack || "").toLowerCase().replaceAll("_", "-");
  return packageNames.some(name => {
    const candidate = name.toLowerCase().replaceAll("_", "-");
    const escaped = candidate.replaceAll(".", "\\.").replaceAll("/", "\\/");
    return new RegExp("(^|[^a-z0-9@])" + escaped + "([^a-z0-9]|$)", "m").test(normalized);
  });
}

export const FRAMEWORK_CATALOG = Object.freeze(FRAMEWORKS.map(({ id, name, language, packages, runtime, note }) => ({
  id, name, language, packages: [...packages], runtime, note
})));

export function detectFrameworks(sources = [], manifests = {}) {
  const sourceText = Array.isArray(sources) ? sources.join("\n") : String(sources || "");
  const manifestText = Object.values(manifests).filter(Boolean).join("\n");
  const pythonDeps = String(manifests.python || "").toLowerCase();
  const matches = [];

  for (const framework of FRAMEWORKS) {
    let detected = framework.source.test(sourceText);
    let detectedBy = detected ? "source_import" : null;

    if (framework.id === "discord.py") {
      const fromDependency = packagePresent(framework.packages, pythonDeps);
      detected = fromDependency;
      detectedBy = fromDependency ? "dependency" : null;
    } else if (framework.id === "py-cord") {
      detected = packagePresent(framework.packages, pythonDeps);
      detectedBy = detected ? "dependency" : null;
    } else if (!detected && framework.packages.length) {
      detected = packagePresent(framework.packages, manifestText);
      detectedBy = detected ? "dependency" : null;
    }

    if (detected) {
      matches.push({
        id: framework.id,
        name: framework.name,
        language: framework.language,
        runtime: framework.runtime,
        detected_by: detectedBy || "source_or_manifest",
        note: framework.note
      });
    }
  }

  if (!matches.some(item => item.id === "discord.py" || item.id === "py-cord") &&
      /(?:^|\n)\s*(?:from\s+discord(?:\.[\w.]+)?\s+import|import\s+discord\b)/m.test(sourceText)) {
    matches.push({
      id: "discord-python-unknown",
      name: "discord import (discord.py / Pycord family)",
      language: "Python",
      runtime: "partial",
      detected_by: "ambiguous_discord_import",
      note: "The source imports discord, but no dependency identifies whether it uses discord.py or Pycord."
    });
  }

  return matches;
}
