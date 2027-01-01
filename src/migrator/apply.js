import {
  copyFile, mkdir, readFile, rename, writeFile
} from "node:fs/promises";
import path from "node:path";

const BRIDGE_GIT_DEPENDENCY = "github:michuucrac-max/bixie-bridge#main";
const DEPENDENCY_SECTIONS = [
  "dependencies", "devDependencies", "optionalDependencies", "peerDependencies"
];

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function atomicWrite(filePath, contents) {
  const temporaryPath = filePath + ".bixie-bridge-tmp-" + process.pid;
  await writeFile(temporaryPath, contents, { flag: "w" });
  await rename(temporaryPath, filePath);
}

function rewriteDiscordImports(source) {
  const expression = /(\bfrom\s*|\bimport\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)(["'])(discord\.js(?:\/builders)?|@discordjs\/builders)\2/g;
  let replacements = 0;
  const output = source.replace(expression, (_match, prefix, quote, specifier) => {
    replacements += 1;
    const target = specifier.endsWith("/builders") || specifier === "@discordjs/builders"
      ? "bixie-bridge/builders" : "bixie-bridge/discord";
    return prefix + quote + target + quote;
  });
  return { output, replacements };
}

/** Read-only preview of the Discord.js import rewrite currently supported by Bridge. */
export function previewDiscordToMatadorSource(source) {
  if (typeof source !== "string") throw new TypeError("Source code must be a string.");
  return rewriteDiscordImports(source);
}

function updateManifest(manifest) {
  const next = structuredClone(manifest);
  let removedDiscordDependency = false;

  for (const section of DEPENDENCY_SECTIONS) {
    const dependencies = next[section];
    if (!dependencies || typeof dependencies !== "object") continue;
    for (const dependency of ["discord.js", "@discordjs/builders"]) {
      if (Object.hasOwn(dependencies, dependency)) {
        delete dependencies[dependency];
        removedDiscordDependency = true;
      }
    }
    if (Object.keys(dependencies).length === 0) delete next[section];
  }

  const dependencies = next.dependencies || {};
  const currentBridgeDependency = dependencies["bixie-bridge"];
  if (currentBridgeDependency && currentBridgeDependency !== BRIDGE_GIT_DEPENDENCY) {
    throw new Error(
      "package.json already declares a different bixie-bridge dependency. Resolve it manually before applying migration."
    );
  }
  next.dependencies = {
    ...dependencies,
    "bixie-bridge": BRIDGE_GIT_DEPENDENCY
  };

  return { manifest: next, removedDiscordDependency };
}

function environmentTemplate() {
  return [
    "# Bixie Bridge · Discord -> Matator",
    "BIXIE_BRIDGE_TARGET=matador",
    "MATADOR_TEST_SERVER_ID=replace-with-a-disposable-test-server-id",
    "",
    "# Put the Matator bot token in the same environment variable currently",
    "# passed to client.login(...). Bridge does not modify or copy your secrets.",
    ""
  ].join("\n");
}

/**
 * Applies only the first, mechanical Discord.js -> Matator preparation.
 * Every changed source file and package.json is copied to a timestamped backup
 * before any project file is written.
 */
export async function applyDiscordToMatadorMigration(projectPath, report) {
  const root = path.resolve(projectPath);

  if (report?.source_platform !== "discord" || report?.detected_sdks?.discord_js !== true) {
    throw new Error("Automatic preparation currently requires a JavaScript project detected as discord.js.");
  }
  if (report?.target_platform !== "matador") {
    throw new Error("This automatic preparation currently supports only Discord -> Matator.");
  }

  const manifestPath = path.join(root, "package.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new Error("A valid package.json is required before applying this migration.", { cause: error });
  }

  const manifestResult = updateManifest(manifest);
  const changes = new Map();
  let rewrittenImports = 0;
  const rewrittenFiles = [];

  for (const relativeFile of report.scanned?.files || []) {
    const extension = path.extname(relativeFile).toLowerCase();
    if (![".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"].includes(extension)) continue;
    const absolute = path.resolve(root, relativeFile);
    if (!absolute.startsWith(root + path.sep)) {
      throw new Error("The scan contains a path outside the selected project.");
    }
    const original = await readFile(absolute, "utf8");
    const result = rewriteDiscordImports(original);
    if (result.replacements) {
      changes.set(absolute, result.output);
      rewrittenImports += result.replacements;
      rewrittenFiles.push(relativeFile);
    }
  }

  if (!rewrittenImports) {
    throw new Error(
      "No supported discord.js or discord.js/builders import was found. No project files were changed."
    );
  }

  const packageContents = JSON.stringify(manifestResult.manifest, null, 2) + "\n";
  changes.set(manifestPath, packageContents);

  const backupRoot = path.join(root, ".bixie-bridge-backups", timestamp());
  const backupEntries = [];
  for (const absolute of changes.keys()) {
    const relative = path.relative(root, absolute);
    const backupPath = path.join(backupRoot, relative);
    await mkdir(path.dirname(backupPath), { recursive: true });
    await copyFile(absolute, backupPath);
    backupEntries.push({ absolute, backupPath });
  }

  const applied = [];
  try {
    for (const [absolute, contents] of changes) {
      await atomicWrite(absolute, contents);
      applied.push(absolute);
    }
  } catch (error) {
    for (const entry of backupEntries) {
      try {
        await copyFile(entry.backupPath, entry.absolute);
      } catch {}
    }
    throw new Error(
      "Migration preparation failed; original files were restored from the backup.",
      { cause: error }
    );
  }

  const envExamplePath = path.join(root, ".env.bridge.example");
  let envExampleCreated = false;
  try {
    await writeFile(envExamplePath, environmentTemplate(), { flag: "wx" });
    envExampleCreated = true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }

  return {
    status: "prepared",
    source_modified: true,
    automatic_rewrite_available: true,
    source_files_rewritten: rewrittenFiles,
    import_specifiers_rewritten: rewrittenImports,
    discord_js_dependency_removed: manifestResult.removedDiscordDependency,
    bridge_dependency: BRIDGE_GIT_DEPENDENCY,
    backup_directory: path.relative(root, backupRoot).split(path.sep).join("/"),
    env_example_created: envExampleCreated,
    note: "Imports and package.json were updated. Run your package manager to refresh the lockfile, configure the Matator token, review the compatibility report and test in a disposable server. No secrets, databases or command data were modified."
  };
}
