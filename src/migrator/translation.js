import { previewDiscordToMatadorSource } from "./apply.js";

const PYTHON_FACADE_FRAMEWORKS = new Set(["discord.py", "py-cord", "nextcord", "disnake", "discord-python-unknown"]);

export function getAvailableTranslationRoutes() {
  return [
    {
      id: "discord-js-to-matador",
      source: "Discord.js",
      languages: ["JavaScript", "TypeScript", "JSX", "TSX"],
      target: "Matator",
      mode: "Reescritura parcial de imports",
      status: "available",
      description: "Cambia imports reconocidos y prepara el manifiesto; las llamadas específicas todavía requieren revisión."
    },
    {
      id: "python-discord-to-matador",
      source: "discord.py / Pycord / Nextcord / Disnake",
      languages: ["Python"],
      target: "Matator",
      mode: "Fachada de compatibilidad parcial",
      status: "available",
      description: "Conserva el código y prepara la instalación de la fachada Python de Bridge. Las APIs no implementadas requieren adaptación."
    }
  ];
}

export function getProjectTranslationRoute(analysis, targetPlatform = analysis?.target_platform) {
  if (!analysis || targetPlatform !== "matador" || analysis.source_platform !== "discord") return null;

  const files = analysis.scanned?.files ?? [];
  const hasJavaScript = files.some(file => /\\.(?:mjs|cjs|js|jsx|ts|tsx)$/i.test(file));
  const hasPackageManifest = files.includes("package.json");
  if (analysis.detected_sdks?.discord_js === true && hasJavaScript && hasPackageManifest) {
    return getAvailableTranslationRoutes()[0];
  }

  const pythonFrameworks = new Set([
    "discord.py", "py-cord", "nextcord", "disnake", "discord-python-unknown"
  ]);
  const frameworks = analysis.detected_sdks?.discord_frameworks ?? [];
  const hasPython = Number(analysis.detected_file_types?.Python || 0) > 0;
  if (analysis.detected_sdks?.discord_py === true && hasPython &&
      frameworks.some(id => pythonFrameworks.has(id))) {
    return getAvailableTranslationRoutes()[1];
  }
  return null;
}

export function translateSourcePreview({ code, analysis, targetPlatform, language } = {}) {
  if (typeof code !== "string") throw new TypeError("Source code must be a string.");
  if (targetPlatform !== "matador") {
    return {
      available: false, mode: "diagnostic", code, replacements: 0, adapter: null,
      note: "La ruta hacia Discord todavía no tiene un traductor de ejecución disponible."
    };
  }

  const frameworks = analysis?.detected_sdks?.discord_frameworks ?? [];
  if (analysis?.detected_sdks?.discord_js === true && language?.id !== "python") {
    const preview = previewDiscordToMatadorSource(code);
    return {
      available: preview.replacements > 0,
      mode: "source-rewrite",
      adapter: "discord.js-to-matador",
      code: preview.output,
      replacements: preview.replacements,
      steps: [
        "Usa bixie-bridge/discord para la superficie compatible de Client y eventos.",
        "Instala Bixie Bridge y configura BIXIE_BRIDGE_TARGET=matador.",
        "Revisa las llamadas de API, comandos, permisos y componentes que el informe marque."
      ],
      note: preview.replacements > 0
        ? "Traducción parcial: se reemplazaron imports de discord.js reconocidos. No convierte automáticamente toda la API ni la lógica del bot."
        : "Se detectó discord.js, pero este archivo no contiene imports que el traductor actual pueda cambiar."
    };
  }

  const pythonFramework = frameworks.find(id => PYTHON_FACADE_FRAMEWORKS.has(id));
  if (pythonFramework && language?.id === "python") {
    return {
      available: true,
      mode: "compatibility-facade",
      adapter: "python-discord-family-to-matador",
      code,
      replacements: 0,
      steps: [
        "Instala Bixie Bridge desde el repositorio con el extra [matador].",
        "Retira la distribución original discord.py, Pycord, Nextcord o Disnake para evitar conflictos en el namespace.",
        "Conserva los imports existentes dentro del subconjunto compatible y usa un token de bot Matador.",
        "Prueba los comandos, componentes y eventos en un servidor de pruebas."
      ],
      note: "No se reescribió el archivo: Bridge ofrece una fachada Python compatible con un subconjunto de estas APIs. Los métodos fuera de ese subconjunto siguen necesitando adaptación manual."
    };
  }

  return {
    available: false,
    mode: "diagnostic",
    adapter: null,
    code,
    replacements: 0,
    steps: [],
    note: "Se detectó código o un SDK, pero no hay un traductor de runtime verificado para esta combinación. Bridge mantiene el original y muestra el diagnóstico sin inventar una conversión."
  };
}
