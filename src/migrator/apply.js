import {
  copyFile, mkdir, readFile, rename, rm, writeFile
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
  let manifestExisted = true;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new Error("package.json exists but is not valid JSON; repair it before migrating.", { cause: error });
    }
    manifestExisted = false;
    const projectName = path.basename(root).toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "bixie-bridge-project";
    manifest = { name: projectName, version: "1.0.0", private: true };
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
    if (absolute === manifestPath && !manifestExisted) {
      backupEntries.push({ absolute, created: true, backupPath: null });
      continue;
    }
    const backupPath = path.join(backupRoot, relative);
    await mkdir(path.dirname(backupPath), { recursive: true });
    await copyFile(absolute, backupPath);
    backupEntries.push({ absolute, created: false, backupPath });
  }

  try {
    for (const [absolute, contents] of changes) {
      await atomicWrite(absolute, contents);
    }
  } catch (error) {
    for (const entry of backupEntries) {
      try {
        if (entry.created) await rm(entry.absolute, { force: true });
        else await copyFile(entry.backupPath, entry.absolute);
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
    changed_files: [
      ...rewrittenFiles,
      "package.json",
      ...(envExampleCreated ? [".env.bridge.example"] : [])
    ],
    created_files: [
      ...(!manifestExisted ? ["package.json"] : []),
      ...(envExampleCreated ? [".env.bridge.example"] : [])
    ],
    manifest_created: !manifestExisted,
    import_specifiers_rewritten: rewrittenImports,
    discord_js_dependency_removed: manifestResult.removedDiscordDependency,
    bridge_dependency: BRIDGE_GIT_DEPENDENCY,
    backup_directory: path.relative(root, backupRoot).split(path.sep).join("/"),
    env_example_created: envExampleCreated,
    note: "Imports and package.json were updated. Run your package manager to refresh the lockfile, configure the Matator token, review the compatibility report and test in a disposable server. No secrets, databases or command data were modified."
  };
}


const PYTHON_BRIDGE_DEPENDENCY =
  "bixie-bridge[matador] @ git+https://github.com/michuucrac-max/bixie-bridge.git@main";

function pythonBridgeEnvironmentTemplate() {
  return [
    "# Bixie Bridge · Python Discord -> Matator",
    "BIXIE_BRIDGE_TARGET=matador",
    "MATADOR_TEST_SERVER_ID=replace-with-a-disposable-test-server-id",
    "",
    "# Keep your existing bot token variable in your secret manager.",
    "# Do not commit real tokens or passwords to this file.",
    ""
  ].join("\n");
}

/**
 * Prepares a Python Discord-family project to use Bridge's packaged,
 * deliberately partial compatibility facade. It does not rewrite user code.
 */
export async function applyPythonDiscordToMatadorMigration(projectPath, report) {
  const root = path.resolve(projectPath);
  const supportedFrameworks = new Set([
    "discord.py", "py-cord", "nextcord", "disnake", "discord-python-unknown"
  ]);
  const detectedFrameworks = report?.detected_sdks?.discord_frameworks ?? [];
  const hasPythonFiles = Number(report?.detected_file_types?.Python || 0) > 0;

  if (report?.source_platform !== "discord" || report?.target_platform !== "matador" ||
      report?.detected_sdks?.discord_py !== true || !hasPythonFiles ||
      !detectedFrameworks.some(id => supportedFrameworks.has(id))) {
    throw new Error("La preparación Python requiere un proyecto detectado de discord.py, Pycord, Nextcord o Disnake.");
  }

  const generated = [
    {
      relativePath: "requirements-bixie-bridge.txt",
      contents: PYTHON_BRIDGE_DEPENDENCY + "\n"
    },
    {
      relativePath: "BIXIE-BRIDGE-PYTHON-MIGRATION.md",
      contents: [
        "# Preparación Python · Bixie Bridge",
        "",
        "Esta preparación configura la fachada Python parcial de Bridge para el destino Matator.",
        "El código fuente original se conserva: no se reescriben imports ni llamadas de API.",
        "",
        "## Instalación",
        "",
        "1. Haz una copia de seguridad de tu manifiesto de dependencias.",
        "2. Retira las dependencias discord.py, py-cord, nextcord o disnake de requirements.txt, pyproject.toml y del gestor/archivo de bloqueo que use el proyecto. No vuelvas a instalarlas: ocupan los mismos namespaces que la fachada de Bridge.",
        "3. Crea un entorno virtual limpio y elimina cualquier instalación previa de esos SDK:",
        "",
        "```bash",
        "python -m pip uninstall -y discord.py py-cord nextcord disnake",
        "```",
        "",
        "4. Instala Bridge y su integración Matator:",
        "",
        "```bash",
        "python -m pip install -r requirements-bixie-bridge.txt",
        "```",
        "",
        "5. Instala después las dependencias restantes del proyecto, sin volver a agregar los SDK de Discord que retiraste.",
        "6. Configura las variables de entorno de Matator y el token del bot mediante tu gestor de secretos.",
        "7. Ejecuta primero el proyecto en un servidor de pruebas y revisa las APIs marcadas como parciales o no compatibles.",
        "",
        "## Alcance",
        "",
        "Bridge incluye alias de imports para discord.py, Pycord, Nextcord y Disnake, pero no reemplaza todas sus APIs.",
        "Comandos complejos, interacciones, permisos, voz, extensiones y funciones exclusivas de cada SDK pueden requerir cambios manuales.",
        "Esta preparación no ejecuta el proyecto ni valida credenciales, comandos o conexiones.",
        ""
      ].join("\n")
    },
    {
      relativePath: ".env.bridge.example",
      contents: pythonBridgeEnvironmentTemplate()
    }
  ];

  const backupRoot = path.join(root, ".bixie-bridge-backups", timestamp());
  const records = [];
  for (const item of generated) {
    const absolute = path.resolve(root, item.relativePath);
    if (!absolute.startsWith(root + path.sep)) {
      throw new Error("La preparación contiene una ruta fuera de la carpeta del proyecto.");
    }
    let existed = false;
    try {
      await readFile(absolute);
      existed = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    let backupPath = null;
    if (existed) {
      backupPath = path.join(backupRoot, item.relativePath);
      await mkdir(path.dirname(backupPath), { recursive: true });
      await copyFile(absolute, backupPath);
    }
    records.push({ ...item, absolute, existed, backupPath });
  }

  try {
    for (const item of records) {
      await mkdir(path.dirname(item.absolute), { recursive: true });
      await atomicWrite(item.absolute, item.contents);
    }
  } catch (error) {
    for (const item of records) {
      try {
        if (item.existed && item.backupPath) await copyFile(item.backupPath, item.absolute);
        else await rm(item.absolute, { force: true });
      } catch {}
    }
    throw new Error("No se pudo preparar la integración Python; los archivos anteriores fueron restaurados.", { cause: error });
  }

  return {
    status: "prepared",
    adapter: "python-discord-family-to-matador",
    source_modified: false,
    automatic_rewrite_available: false,
    source_files_rewritten: [],
    changed_files: generated.map(item => item.relativePath),
    generated_files: generated.map(item => item.relativePath),
    bridge_dependency: PYTHON_BRIDGE_DEPENDENCY,
    backup_directory: path.relative(root, backupRoot).split(path.sep).join("/"),
    note: "Se generaron instrucciones, dependencia y plantilla de entorno. El código original se conserva y usa la fachada Python parcial de Bridge; revisa las APIs y prueba en un servidor desechable."
  };
}
