const LANGUAGES = Object.freeze({
  javascript: { label: "JavaScript", extension: ".js", extensions: [".js", ".mjs", ".cjs"] },
  jsx: { label: "JSX", extension: ".jsx", extensions: [".jsx"] },
  typescript: { label: "TypeScript", extension: ".ts", extensions: [".ts"] },
  tsx: { label: "TSX", extension: ".tsx", extensions: [".tsx"] },
  python: { label: "Python", extension: ".py", extensions: [".py"] },
  java: { label: "Java", extension: ".java", extensions: [".java"] },
  kotlin: { label: "Kotlin", extension: ".kt", extensions: [".kt", ".kts"] },
  csharp: { label: "C#", extension: ".cs", extensions: [".cs"] },
  go: { label: "Go", extension: ".go", extensions: [".go"] },
  rust: { label: "Rust", extension: ".rs", extensions: [".rs"] },
  php: { label: "PHP", extension: ".php", extensions: [".php"] },
  lua: { label: "Lua", extension: ".lua", extensions: [".lua"] },
  html: { label: "HTML", extension: ".html", extensions: [".html", ".htm"] },
  css: { label: "CSS", extension: ".css", extensions: [".css"] },
  json: { label: "JSON", extension: ".json", extensions: [".json"] }
});

const EXTENSION_LANGUAGE = new Map(
  Object.entries(LANGUAGES).flatMap(([id, value]) => value.extensions.map(extension => [extension, id]))
);

const SIGNALS = [
  ["python", /(?:^|\n)\s*(?:from\s+(?:discord|nextcord|disnake|hikari|interactions)\b|import\s+(?:discord|nextcord|disnake|hikari|interactions)\b|async\s+def\s+|def\s+\w+\s*\()/m, 8],
  ["python", /(?:@(?:bot|client)\.(?:event|command)|bot\.run\s*\(|if\s+__name__\s*==\s*["']__main__["'])/, 5],
  ["javascript", /(?:import\s+.+\s+from\s+["']|require\s*\(|export\s+(?:default|const|function|class)|\b(?:const|let|var)\s+\w+\s*=)/, 4],
  ["javascript", /(?:from\s+["']discord\.js["']|require\s*\(\s*["']discord\.js["']|client\.on\s*\(|module\.exports)/, 8],
  ["typescript", /(?:interface\s+\w+\s*\{|type\s+\w+\s*=|:\s*(?:string|number|boolean|Promise)(?:<[^>]+>)?)/, 14],
  ["jsx", /(?:return\s*\(\s*<[A-Za-z]|=>\s*<[A-Za-z]|<[A-Z][A-Za-z0-9]*(?:\s|>))/, 7],
  ["java", /(?:^|\n)\s*(?:package\s+[\w.]+;|import\s+net\.dv8tion\.|public\s+class\s+\w+)/m, 7],
  ["kotlin", /(?:^|\n)\s*(?:package\s+[\w.]+|import\s+net\.dv8tion\.|(?:suspend\s+)?fun\s+main\s*\()/m, 7],
  ["csharp", /(?:using\s+(?:Discord|System)\.[\w.]+\s*;|namespace\s+\w+|public\s+class\s+\w+)/, 6],
  ["go", /(?:^|\n)\s*package\s+main\s*(?:\n|$)|func\s+(?:main|New)\s*\(/m, 7],
  ["rust", /(?:use\s+(?:serenity|twilight)::|fn\s+main\s*\(|#\[tokio::main\])/, 7],
  ["php", /(?:^|\s)<\?php|\$[a-zA-Z_]\w*\s*=\s*new\s+/m, 8],
  ["lua", /(?:local\s+\w+\s*=|function\s+\w+[.:]?\w*\s*\(|require\s*\(\s*["']discordia["'])/, 6],
  ["html", /<!doctype\s+html|<html(?:\s|>)/i, 8],
  ["css", /(?:^|\n)\s*[@.#]?[\w-]+(?:\s*,\s*[\w.#-]+)*\s*\{\s*[\w-]+\s*:/m, 4],
  ["json", /^\s*[\[{][\s\S]*[\]}]\s*$/, 2]
];

export function supportedSourceLanguages() {
  return Object.entries(LANGUAGES).map(([id, value]) => ({
    id, label: value.label, extension: value.extension
  }));
}

export function detectSourceLanguage(code, fileName = "") {
  const source = String(code ?? "");
  const extension = String(fileName).toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  const extensionId = EXTENSION_LANGUAGE.get(extension) ?? null;
  const scores = new Map();
  for (const [id, pattern, weight] of SIGNALS) {
    pattern.lastIndex = 0;
    if (pattern.test(source)) scores.set(id, (scores.get(id) ?? 0) + weight);
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const strongest = ranked[0];
  const extensionScore = extensionId ? scores.get(extensionId) : undefined;
  const selected = strongest && extensionScore !== undefined &&
    strongest[1] - extensionScore <= 1
    ? [extensionId, extensionScore]
    : strongest;
  const strongId = selected && selected[1] >= 6 ? selected[0] : null;
  const id = strongId ?? extensionId ?? selected?.[0] ?? "unknown";
  const info = LANGUAGES[id];
  const confidence = strongId ? Math.min(0.99, 0.65 + selected[1] / 40)
    : extensionId ? 0.95 : selected ? Math.min(0.7, selected[1] / 10) : 0;
  const reason = strongId && strongId !== extensionId ? "content"
    : extensionId ? "extension"
      : strongId ? "content" : "unknown";

  return {
    id,
    label: info?.label ?? "No detectado",
    extension: info?.extension ?? (extension || ".txt"),
    confidence: Number(confidence.toFixed(2)),
    detected_by: reason,
    extension_mismatch: Boolean(strongId && extensionId && strongId !== extensionId)
  };
}

export function normalizeSnippetFilename(fileName, detection) {
  const raw = String(fileName ?? "").trim();
  const safe = raw && /^[a-zA-Z0-9._-]+$/.test(raw) && raw === raw.split(/[\\/]/).pop();
  const stem = safe ? raw.replace(/\.[^.]+$/, "") : "snippet";
  if (!detection?.extension || detection.id === "unknown") return safe ? raw : "snippet.txt";
  return stem + detection.extension;
}
