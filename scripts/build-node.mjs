import { build } from "esbuild";
import JavaScriptObfuscator from "javascript-obfuscator";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const sourceManifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const outputDir = path.join(root, "dist", "node");
await mkdir(outputDir, { recursive: true });

const result = await build({
  entryPoints: [path.join(root, "src", "index.js")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  target: "node22",
  minify: true,
  treeShaking: true,
  legalComments: "none",
  charset: "utf8"
});

if (result.outputFiles.length !== 1) {
  throw new Error("Expected exactly one bundled JavaScript output.");
}

const obfuscated = JavaScriptObfuscator.obfuscate(result.outputFiles[0].text, {
  compact: true,
  identifierNamesGenerator: "hexadecimal",
  renameGlobals: false,
  stringArray: true,
  stringArrayEncoding: ["base64"],
  stringArrayThreshold: 0.65,
  transformObjectKeys: false,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  selfDefending: false,
  debugProtection: false,
  sourceMap: false,
  unicodeEscapeSequence: false
}).getObfuscatedCode();

const packageManifest = {
  name: "bixie-bridge",
  version: sourceManifest.version,
  description: "Prebuilt obfuscated Bixie Bridge runtime for Node.js",
  type: "module",
  main: "./index.js",
  exports: { ".": "./index.js" },
  engines: { node: ">=22" },
  license: sourceManifest.license ?? "UNLICENSED",
  repository: {
    type: "git",
    url: "https://github.com/michuucrac-max/bixie-bridge.git"
  },
  files: ["index.js", "README.md", "LICENSE"]
};

await writeFile(path.join(outputDir, "index.js"), obfuscated + "\n", "utf8");
await writeFile(
  path.join(outputDir, "package.json"),
  JSON.stringify(packageManifest, null, 2) + "\n",
  "utf8"
);
await cp(path.join(root, "README.md"), path.join(outputDir, "README.md"));
await cp(path.join(root, "LICENSE"), path.join(outputDir, "LICENSE"));

const built = await import(pathToFileURL(path.join(outputDir, "index.js")).href);
for (const name of [
  "createEnvelope",
  "validateEnvelope",
  "translateDiscordPermissions",
  "translateMatadorPermissions"
]) {
  if (typeof built[name] !== "function") {
    throw new Error("Obfuscated package is missing export: " + name);
  }
}

const permissionCheck = built.translateDiscordPermissions("8");
if (permissionCheck.bitfield !== "1") {
  throw new Error("Obfuscated package smoke test failed.");
}

console.log("Built and smoke-tested obfuscated Node package:", sourceManifest.version);
