import assert from "node:assert/strict";
import test from "node:test";
import {
  detectSourceLanguage,
  normalizeSnippetFilename,
  translateSourcePreview,
  erisMessageEvent,
  discordenoMessageEvent,
  erisMessageToMatadorCards,
  discordenoMessageToMatadorCards
} from "../src/index.js";

test("language detection follows source syntax when extension is wrong", () => {
  const python = "@bot.event\nasync def on_ready():\n    print('ready')\n";
  const pythonResult = detectSourceLanguage(python, "snippet.js");
  assert.equal(pythonResult.id, "python");
  assert.equal(pythonResult.detected_by, "content");
  assert.equal(normalizeSnippetFilename("snippet.js", pythonResult), "snippet.py");

  const javascript = 'import { Client } from "discord.js";\nconst bot = new Client();\n';
  const javascriptResult = detectSourceLanguage(javascript, "snippet.py");
  assert.equal(javascriptResult.id, "javascript");
  assert.equal(normalizeSnippetFilename("snippet.py", javascriptResult), "snippet.js");

  const typescript = 'import { Client } from "discord.js";\\ninterface Options { token: string }\\nconst config: Options = { token: "test" };\\n';
  const typescriptResult = detectSourceLanguage(typescript, "bot.js");
  assert.equal(typescriptResult.id, "typescript");
  assert.equal(normalizeSnippetFilename("bot.js", typescriptResult), "bot.ts");

  const jsx = "const App = () => <Widget />;\\n";
  const jsxResult = detectSourceLanguage(jsx, "view.js");
  assert.equal(jsxResult.id, "jsx");
  assert.equal(normalizeSnippetFilename("view.js", jsxResult), "view.jsx");
});

test("Python Discord-family code receives an explicit compatibility-facade plan", () => {
  const code = "import nextcord\nfrom nextcord.ext import commands\nbot = commands.Bot(command_prefix='!')\n";
  const analysis = {
    detected_sdks: { discord_js: false, discord_frameworks: ["nextcord"] }
  };
  const result = translateSourcePreview({
    code, analysis, targetPlatform: "matador", language: { id: "python" }
  });
  assert.equal(result.available, true);
  assert.equal(result.mode, "compatibility-facade");
  assert.equal(result.code, code);
  assert.match(result.note, /no se reescribió/i);
  assert.ok(result.steps.length >= 3);
});

test("Eris and Discordeno messages normalize into Matador cards", () => {
  const eris = erisMessageToMatadorCards({
    id: "m1", channelID: "c1", guildID: "g1", content: "hola",
    author: { id: "u1", username: "Eris user" }, attachments: []
  });
  assert.equal(eris.cards[0].title, "Eris user");
  assert.equal(eris.cards[0].text, "hola");
  assert.equal(eris.metadata.source_channel_id, "c1");

  const discordeno = discordenoMessageToMatadorCards({
    id: "m2", channelId: "c2", guildId: "g2", content: "hello",
    author: { id: "u2", username: "Discordeno user" }, attachments: []
  });
  assert.equal(discordeno.cards[0].title, "Discordeno user");
  assert.equal(discordeno.cards[0].text, "hello");
  assert.equal(discordeno.metadata.source_channel_id, "c2");
});

test("Eris and Discordeno event adapters create validated Bridge envelopes", () => {
  const eris = erisMessageEvent("message.created", {
    id: "m1", channelID: "c1", guildID: "g1", content: "hi", author: { id: "u1", username: "user" }
  });
  assert.equal(eris.source.platform, "discord");
  assert.equal(eris.source.server_id, "g1");
  assert.equal(eris.payload.message.channel_id, "c1");

  const discordeno = discordenoMessageEvent("message.created", {
    id: "m2", channelId: "c2", guildId: "g2", content: "hello", author: { id: "u2", username: "user" }
  });
  assert.equal(discordeno.source.resource_id, "m2");
  assert.equal(discordeno.payload.message.content, "hello");
});
