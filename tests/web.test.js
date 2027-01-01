import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import yazl from "yazl";
import {
  createBridgeWebServer,
  isSensitiveProjectPath,
  normalizeArchivePath
} from "../web/server.js";

function createZip(entries) {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    const chunks = [];
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.once("error", reject);
    zip.outputStream.once("end", () => resolve(Buffer.concat(chunks)));
    for (const [name, content] of Object.entries(entries)) {
      zip.addBuffer(Buffer.from(content), name);
    }
    zip.end();
  });
}

async function withServer(callback) {
  const directory = await mkdtemp(path.join(tmpdir(), "bixie-bridge-web-test-"));
  const server = createBridgeWebServer({
    storageRoot: path.join(directory, "sessions"),
    sessionTtlMs: 60_000
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const baseUrl = "http://127.0.0.1:" + address.port;
  try {
    await callback(baseUrl);
  } finally {
    const closing = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections?.();
    await closing;
    await rm(directory, { recursive: true, force: true });
  }
}

test("archive path validation rejects traversal and absolute paths", () => {
  assert.throws(() => normalizeArchivePath("../outside.js"), /salir de la carpeta/);
  assert.throws(() => normalizeArchivePath("folder/../../outside.js"), /salir de la carpeta/);
  assert.throws(() => normalizeArchivePath("/etc/passwd"), /ruta absoluta/);
  assert.throws(() => normalizeArchivePath("C:\\\\Windows\\\\system.ini"), /ruta absoluta/);
  assert.equal(normalizeArchivePath("src/main.js"), "src/main.js");
});

test("known credential files are excluded but safe examples remain", () => {
  assert.equal(isSensitiveProjectPath(".env"), true);
  assert.equal(isSensitiveProjectPath(".env.production"), true);
  assert.equal(isSensitiveProjectPath(".env.example"), false);
  assert.equal(isSensitiveProjectPath(".env.bridge.example"), false);
  assert.equal(isSensitiveProjectPath("config/private.pem"), true);
  assert.equal(isSensitiveProjectPath("config/app.json"), false);
});

test("health endpoint responds and web assets are served", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const health = await fetch(baseUrl + "/healthz");
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, "ok");

    const page = await fetch(baseUrl + "/");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Bixie Bridge/);
    assert.equal(page.headers.get("x-frame-options"), "DENY");
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  });
});

test("Discord.js ZIP is analyzed, prepared with visible diffs and downloadable", { timeout: 25_000 }, async () => {
  await withServer(async baseUrl => {
    const archive = await createZip({
      "sample-bot/package.json": JSON.stringify({
        name: "sample-bot",
        version: "1.0.0",
        dependencies: { "discord.js": "^14.0.0" }
      }, null, 2),
      "sample-bot/src/index.js": [
        'import { Client } from "discord.js";',
        "const client = new Client({ intents: [] });",
        "client.login(process.env.BOT_TOKEN);",
        ""
      ].join("\n"),
      "sample-bot/.env": "BOT_TOKEN=do-not-include"
    });

    const form = new FormData();
    form.append("project", new Blob([archive], { type: "application/zip" }), "sample-bot.zip");
    form.append("targetPlatform", "matador");

    const upload = await fetch(baseUrl + "/api/projects", { method: "POST", body: form });
    const project = await upload.json();
    assert.equal(upload.status, 201, JSON.stringify(project));
    assert.equal(project.analysis.source_platform, "discord");
    assert.equal(project.can_prepare, true);
    assert.equal(project.upload.omitted_sensitive_or_generated_files, 1);
    assert.equal(project.analysis.project.name, "sample-bot");
    assert.equal(typeof project.id, "string");

    const prepare = await fetch(baseUrl + "/api/projects/" + project.id + "/prepare", { method: "POST" });
    const prepared = await prepare.json();
    assert.equal(prepare.status, 200, JSON.stringify(prepared));
    assert.equal(prepared.prepared, true);
    assert.ok(prepared.patches.some(item => item.path === "src/index.js"));
    assert.ok(prepared.patches.some(item => item.path === "package.json"));

    const download = await fetch(baseUrl + "/api/projects/" + project.id + "/download");
    assert.equal(download.status, 200);
    assert.ok(download.headers.get("content-type").includes("application/zip"));
    const output = Buffer.from(await download.arrayBuffer());
    assert.equal(output.subarray(0, 2).toString("ascii"), "PK");

    const deletion = await fetch(baseUrl + "/api/projects/" + project.id, { method: "DELETE" });
    assert.equal(deletion.status, 200);
    const expired = await fetch(baseUrl + "/api/projects/" + project.id);
    assert.equal(expired.status, 404);
  });
});

test("Bridge identifies the sample static website ZIP and keeps it diagnostic-only", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const archive = await createZip({
      "bridge-prueba/index.html": "<!doctype html><html><head><link rel='stylesheet' href='style.css'></head><body><script src='script.js'></script></body></html>",
      "bridge-prueba/style.css": "body { color: #fff; }",
      "bridge-prueba/script.js": 'document.querySelector("body");'
    });
    const form = new FormData();
    form.append("project", new Blob([archive], { type: "application/zip" }), "bridge-prueba.zip");
    form.append("targetPlatform", "matador");
    const response = await fetch(baseUrl + "/api/projects", { method: "POST", body: form });
    const project = await response.json();
    assert.equal(response.status, 201, JSON.stringify(project));
    assert.equal(project.analysis.source_platform, "web");
    assert.equal(project.analysis.project.kind, "static_web");
    assert.deepEqual(project.analysis.detected_file_types, { HTML: 1, CSS: 1, JavaScript: 1 });
    assert.equal(project.analysis.scanned.source_files, 3);
    assert.equal(project.can_prepare, false);
  });
});

test("Standalone Python source files are accepted and receive the Matator compatibility preparation", { timeout: 25_000 }, async () => {
  await withServer(async baseUrl => {
    const code = [
      "import nextcord",
      "from nextcord.ext import commands",
      "bot = commands.Bot(command_prefix='!')",
      "",
      "@bot.event",
      "async def on_ready():",
      "    print('ready')",
      ""
    ].join("\n");
    const form = new FormData();
    form.append("project", new Blob([code], { type: "text/x-python" }), "standalone-bot.py");
    form.append("targetPlatform", "matador");

    const response = await fetch(baseUrl + "/api/projects", { method: "POST", body: form });
    const project = await response.json();
    assert.equal(response.status, 201, JSON.stringify(project));
    assert.equal(project.upload.input_type, "source");
    assert.equal(project.upload.file_name, "standalone-bot.py");
    assert.equal(project.analysis.detected_sdks.discord_py, true);
    assert.equal(project.can_prepare, true);

    const prepare = await fetch(baseUrl + "/api/projects/" + project.id + "/prepare", { method: "POST" });
    const prepared = await prepare.json();
    assert.equal(prepare.status, 200, JSON.stringify(prepared));
    assert.equal(prepared.prepared, true);
    assert.equal(prepared.migration.adapter, "python-discord-family-to-matador");
  });
});

test("Standalone Java source files are accepted for diagnostics without claiming an automatic conversion", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const code = "import net.dv8tion.jda.api.JDA;\npublic class Bot {}\n";
    const form = new FormData();
    form.append("project", new Blob([code], { type: "text/x-java-source" }), "Bot.java");
    form.append("targetPlatform", "matador");

    const response = await fetch(baseUrl + "/api/projects", { method: "POST", body: form });
    const project = await response.json();
    assert.equal(response.status, 201, JSON.stringify(project));
    assert.equal(project.upload.input_type, "source");
    assert.equal(project.analysis.detected_file_types.Java, 1);
    assert.equal(project.can_prepare, false);
  });
});

test("pasted Discord.js snippets return a read-only Matator translation preview", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const code = [
      'import { Client } from "discord.js";',
      "const client = new Client({ intents: [] });",
      'client.on("messageCreate", message => message.channel.send("hello"));',
      ""
    ].join("\n");
    const response = await fetch(baseUrl + "/api/snippets/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, fileName: "sample.js", targetPlatform: "matador" })
    });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.analysis.source_platform, "discord");
    assert.equal(payload.analysis.scanned.source_files, 1);
    assert.equal(payload.translation.available, true);
    assert.equal(payload.translation.replacements, 1);
    assert.ok(payload.translation.code.includes("bixie-bridge/discord"));
    assert.match(payload.translation.note, /Traducción parcial/);
    assert.ok(!payload.translation.code.includes('from "discord.js"'));
  });
});

test("pasted snippets for unsupported routes remain diagnostic-only", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const code = 'import { Client } from "discord.js";\nconst bot = new Client();\n';
    const response = await fetch(baseUrl + "/api/snippets/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, fileName: "sample.js", targetPlatform: "discord" })
    });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.translation.available, false);
    assert.equal(payload.translation.code, code);
    assert.match(payload.translation.note, /no hay un traductor de runtime verificado|no tiene un traductor de ejecución/i);
  });
});

test("unsupported routes get a report without claiming automatic translation", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const archive = await createZip({
      "package.json": JSON.stringify({ name: "unknown-project", dependencies: {} }),
      "src/main.js": "export function run() { return true; }\n"
    });
    const form = new FormData();
    form.append("project", new Blob([archive], { type: "application/zip" }), "unknown-project.zip");
    form.append("targetPlatform", "discord");

    const upload = await fetch(baseUrl + "/api/projects", { method: "POST", body: form });
    const project = await upload.json();
    assert.equal(upload.status, 201, JSON.stringify(project));
    assert.equal(project.can_prepare, false);

    const prepare = await fetch(baseUrl + "/api/projects/" + project.id + "/prepare", { method: "POST" });
    assert.equal(prepare.status, 409);
    const message = await prepare.json();
    assert.match(message.error, /No hay una ruta de preparación compatible/);
  });
});

test("pasted Python Nextcord code is detected by content even with a JavaScript filename", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const code = [
      "import nextcord",
      "from nextcord.ext import commands",
      "bot = commands.Bot(command_prefix='!')",
      "",
      "@bot.event",
      "async def on_ready():",
      "    print('ready')",
      ""
    ].join("\n");
    const response = await fetch(baseUrl + "/api/snippets/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, fileName: "pasted.js", targetPlatform: "matador" })
    });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.language.id, "python");
    assert.equal(payload.analyzed_file_name, "pasted.py");
    assert.equal(payload.analysis.source_platform, "discord");
    assert.equal(payload.translation.available, true);
    assert.equal(payload.translation.mode, "compatibility-facade");
    assert.equal(payload.translation.code, code);
    assert.match(payload.translation.note, /fachada Python compatible/i);
  });
});

test("snippet preview accepts Java, C#, Go, Rust, PHP, Lua and web source files", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const samples = [
      ["sample.java", "import net.dv8tion.jda.api.JDA;\npublic class Bot {}"],
      ["sample.cs", "using Discord.WebSocket;\npublic class Bot {}"],
      ["sample.go", "package main\nfunc main() {}"],
      ["sample.rs", "use serenity::prelude::*;\nfn main() {}"],
      ["sample.php", "<?php\n$bot = new Bot();"],
      ["sample.lua", "local discordia = require('discordia')"],
      ["sample.html", "<!doctype html><html><body>hi</body></html>"],
      ["sample.css", "body { color: white; }"],
      ["sample.json", "{\n  \"name\": \"bot\"\n}"]
    ];
    for (const [fileName, code] of samples) {
      const response = await fetch(baseUrl + "/api/snippets/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, fileName, targetPlatform: "matador" })
      });
      const payload = await response.json();
      assert.equal(response.status, 200, fileName + ": " + JSON.stringify(payload));
      assert.equal(payload.language.extension, "." + fileName.split(".").pop());
      assert.equal(payload.translation.available, false);
      assert.equal(payload.translation.code, code);
    }
  });
});


test("translation route catalogue lists only prepared source-to-Matator paths", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const response = await fetch(baseUrl + "/api/routes");
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.target, "matador");
    assert.deepEqual(payload.routes.map(route => route.id), [
      "discord-js-to-matador",
      "python-discord-to-matador"
    ]);
    assert.ok(payload.routes.every(route => route.status === "available"));
  });
});

test("Python Nextcord ZIP receives a prepared Bridge compatibility package and review files", { timeout: 25_000 }, async () => {
  await withServer(async baseUrl => {
    const archive = await createZip({
      "sample-python-bot/bot.py": [
        "import nextcord",
        "from nextcord.ext import commands",
        "bot = commands.Bot(command_prefix='!')",
        "",
        "@bot.event",
        "async def on_ready():",
        "    print('ready')",
        ""
      ].join("\n"),
      "sample-python-bot/requirements.txt": "nextcord>=2.0\n"
    });
    const form = new FormData();
    form.append("project", new Blob([archive], { type: "application/zip" }), "sample-python-bot.zip");
    form.append("targetPlatform", "matador");

    const upload = await fetch(baseUrl + "/api/projects", { method: "POST", body: form });
    const project = await upload.json();
    assert.equal(upload.status, 201, JSON.stringify(project));
    assert.equal(project.analysis.source_platform, "discord");
    assert.equal(project.analysis.detected_sdks.discord_py, true);
    assert.equal(project.can_prepare, true);

    const prepare = await fetch(baseUrl + "/api/projects/" + project.id + "/prepare", { method: "POST" });
    const prepared = await prepare.json();
    assert.equal(prepare.status, 200, JSON.stringify(prepared));
    assert.equal(prepared.prepared, true);
    assert.equal(prepared.migration.adapter, "python-discord-family-to-matador");
    assert.ok(prepared.patches.some(item => item.path === "requirements-bixie-bridge.txt" && item.created));
    assert.ok(prepared.patches.some(item => item.path === "BIXIE-BRIDGE-PYTHON-MIGRATION.md" && item.created));
    assert.ok(prepared.patches.some(item => item.path === ".env.bridge.example" && item.created));

    const refreshed = await fetch(baseUrl + "/api/projects/" + project.id);
    const current = await refreshed.json();
    assert.equal(refreshed.status, 200);
    assert.equal(current.prepared, true);
    assert.equal(current.can_prepare, false);
  });
});

test("Discord.js projects without package.json receive a generated manifest and preparation", { timeout: 25_000 }, async () => {
  await withServer(async baseUrl => {
    const archive = await createZip({
      "sample-bot/index.js": 'import { Client } from "discord.js";\nconst bot = new Client();\n'
    });
    const form = new FormData();
    form.append("project", new Blob([archive], { type: "application/zip" }), "sample-bot.zip");
    form.append("targetPlatform", "matador");
    const response = await fetch(baseUrl + "/api/projects", { method: "POST", body: form });
    const project = await response.json();
    assert.equal(response.status, 201, JSON.stringify(project));
    assert.equal(project.analysis.detected_sdks.discord_js, true);
    assert.equal(project.can_prepare, true);

    const prepare = await fetch(baseUrl + "/api/projects/" + project.id + "/prepare", { method: "POST" });
    const prepared = await prepare.json();
    assert.equal(prepare.status, 200, JSON.stringify(prepared));
    assert.equal(prepared.prepared, true);
    assert.ok(prepared.patches.some(item => item.path === "package.json" && item.created));
    assert.ok(prepared.patches.some(item => item.path === "index.js"));
  });
});


test("pasted snippets can explicitly select a language and normalize the source extension", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const response = await fetch(baseUrl + "/api/snippets/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: "import discord\\nfrom discord.ext import commands\\nbot = commands.Bot(command_prefix='!')\\n",
        fileName: "snippet.js",
        languageId: "python",
        targetPlatform: "matador"
      })
    });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.language.id, "python");
    assert.equal(payload.language.detected_by, "manual");
    assert.equal(payload.analyzed_file_name, "snippet.py");
  });
});

test("pasted snippets reject unknown manually selected languages", { timeout: 15_000 }, async () => {
  await withServer(async baseUrl => {
    const response = await fetch(baseUrl + "/api/snippets/preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: "print('hello')",
        fileName: "snippet.py",
        languageId: "cobol",
        targetPlatform: "matador"
      })
    });
    const payload = await response.json();
    assert.equal(response.status, 400);
    assert.match(payload.error, /lenguaje seleccionado/);
  });
});
