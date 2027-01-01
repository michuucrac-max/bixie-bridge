const form = document.querySelector("#upload-form");
const fileInput = document.querySelector("#project-file");
const dropzone = document.querySelector("#dropzone");
const fileTitle = document.querySelector("#file-title");
const fileSubtitle = document.querySelector("#file-subtitle");
const consent = document.querySelector("#upload-consent");
const analyzeButton = document.querySelector("#analyze-button");
const uploadStatus = document.querySelector("#upload-status");
const results = document.querySelector("#results");
const prepareButton = document.querySelector("#prepare-button");
const downloadButton = document.querySelector("#download-button");
const deleteButton = document.querySelector("#delete-session");
const snippetInput = document.querySelector("#snippet-code");
const snippetFileName = document.querySelector("#snippet-filename");
const snippetButton = document.querySelector("#analyze-snippet");
const snippetProjectButton = document.querySelector("#snippet-use-project");
const snippetLanguage = document.querySelector("#snippet-language");
const snippetStatus = document.querySelector("#snippet-status");
const snippetPreview = document.querySelector("#snippet-preview");
const snippetGutter = document.querySelector("#snippet-gutter");
const snippetHighlight = document.querySelector("#snippet-highlight");
const snippetDetectedLanguage = document.querySelector("#snippet-detected-language");
const snippetEditor = document.querySelector("#snippet-editor");
const snippetExpand = document.querySelector("#snippet-expand");
const snippetOpenFile = document.querySelector("#snippet-open-file");
const snippetLocalFile = document.querySelector("#snippet-local-file");
const snippetState = { hasPreview: false, timer: null, request: 0, lastCode: "", outputCode: "", language: "unknown", busy: false };
const state = { file: null, id: null, analysis: null, prepared: false, expiresAt: null, uploading: false };
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_SOURCE_FILE_BYTES = 16 * 1024 * 1024;
const availableRoutes = document.querySelector("#available-routes");

const LANGUAGE_KEYWORDS = {
  javascript: new Set(["const","let","var","function","return","async","await","new","class","extends","import","from","export","default","if","else","throw","try","catch","for","while","switch","case","break","true","false","null","undefined"]),
  typescript: new Set(["const","let","var","function","return","async","await","new","class","extends","implements","interface","type","import","from","export","default","if","else","throw","try","catch","for","while","true","false","null","undefined","public","private"]),
  python: new Set(["def","class","return","async","await","import","from","as","if","elif","else","for","while","in","not","and","or","try","except","finally","with","pass","raise","True","False","None","self","lambda"]),
  java: new Set(["public","private","protected","static","final","void","class","interface","extends","implements","new","return","if","else","for","while","try","catch","throw","import","package","this","true","false","null"]),
  kotlin: new Set(["fun","val","var","class","object","interface","suspend","return","if","else","when","for","while","try","catch","import","package","this","true","false","null"]),
  csharp: new Set(["using","namespace","public","private","protected","static","async","await","class","interface","return","if","else","for","foreach","while","new","var","true","false","null"]),
  go: new Set(["package","import","func","var","const","type","struct","interface","return","if","else","for","range","go","defer","select","case","true","false","nil"]),
  rust: new Set(["fn","let","mut","pub","use","mod","struct","enum","impl","trait","async","await","return","if","else","match","loop","while","for","true","false","Some","None"]),
  php: new Set(["function","class","public","private","protected","static","return","if","else","foreach","while","new","use","namespace","true","false","null"]),
  lua: new Set(["local","function","return","if","then","elseif","else","end","for","while","do","repeat","until","in","not","and","or","true","false","nil"])
};

function escapeCode(value) {
  return String(value).replace(/[&<>"]/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  })[character]);
}

function quickDetectLanguage(code) {
  const source = String(code || "");
  if (snippetLanguage?.value && snippetLanguage.value !== "auto") return snippetLanguage.value;
  if (/(?:from\s+(?:discord|nextcord|disnake)\b|import\s+(?:discord|nextcord|disnake)\b|async\s+def\s+|@(?:bot|client)\.(?:event|command))/.test(source)) return "python";
  if (/(?:interface\s+\w+\s*\{|type\s+\w+\s*=|:\s*(?:string|number|boolean|Promise)(?:<[^>]+>)?)/.test(source)) return "typescript";
  if (/(?:return\s*\(\s*<[A-Za-z]|=>\s*<[A-Za-z]|<[A-Z][A-Za-z0-9]*(?:\s|>))/.test(source)) return "jsx";
  if (/<\?php/.test(source)) return "php";
  if (/(?:use\s+(?:serenity|twilight)::|#\[tokio::main\]|fn\s+main\s*\()/.test(source)) return "rust";
  if (/(?:package\s+main\s*\n|func\s+main\s*\()/.test(source)) return "go";
  if (/(?:using\s+Discord\.[\w.]+\s*;|namespace\s+\w+;)/.test(source)) return "csharp";
  if (/(?:import\s+net\.dv8tion\.|public\s+class\s+\w+)/.test(source)) return "java";
  if (/(?:suspend\s+fun\s+|fun\s+main\s*\()/.test(source)) return "kotlin";
  if (/(?:<!doctype\s+html|<html(?:\s|>))/i.test(source)) return "html";
  if (/^\s*[\[{][\s\S]*[\]}]\s*$/.test(source)) return "json";
  if (/(?:from\s+["']discord\.js["']|require\s*\(\s*["']discord\.js["']|\b(?:const|let|var)\s+\w+\s*=|client\.on\s*\()/.test(source)) return "javascript";
  const extension = snippetFileName ? (snippetFileName.value.toLowerCase().match(/\.[a-z0-9]+$/) || [])[0] || "" : "";
  return ({
    ".js":"javascript",".mjs":"javascript",".cjs":"javascript",".jsx":"javascript",
    ".ts":"typescript",".tsx":"typescript",".py":"python",".java":"java",".kt":"kotlin",
    ".cs":"csharp",".go":"go",".rs":"rust",".php":"php",".lua":"lua",
    ".html":"html",".htm":"html",".css":"css",".json":"json"
  })[extension] || "unknown";
}

function highlightCode(source, language = "unknown") {
  const code = String(source || "");
  if (!code) return " ";
  const keywords = LANGUAGE_KEYWORDS[language] || LANGUAGE_KEYWORDS.javascript;
  const tokenPattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b/g;
  let result = "";
  let cursor = 0;
  for (const match of code.matchAll(tokenPattern)) {
    const token = match[0];
    const index = match.index ?? 0;
    result += escapeCode(code.slice(cursor, index));
    let kind = "";
    if (token.startsWith("//") || token.startsWith("#") || token.startsWith("/*")) kind = "comment";
    else if (/^["'\x60]/.test(token)) kind = "string";
    else if (/^\d/.test(token)) kind = "number";
    else if (keywords.has(token)) kind = "keyword";
    else if (/^\w/.test(token) && /^\s*\(/.test(code.slice(index + token.length))) kind = "function";
    result += kind ? '<span class="tok-' + kind + '">' + escapeCode(token) + "</span>" : escapeCode(token);
    cursor = index + token.length;
  }
  result += escapeCode(code.slice(cursor));
  return result;
}

function refreshCodeEditor(language = null) {
  const code = snippetInput.value;
  const detected = language || quickDetectLanguage(code);
  snippetState.language = detected;
  if (snippetDetectedLanguage) {
    const labels = {
      javascript:"JavaScript", jsx:"JSX", typescript:"TypeScript", tsx:"TSX", python:"Python",
      java:"Java", kotlin:"Kotlin", csharp:"C#", go:"Go", rust:"Rust", php:"PHP",
      lua:"Lua", html:"HTML", css:"CSS", json:"JSON", unknown:"Lenguaje sin detectar"
    };
    snippetDetectedLanguage.textContent = labels[detected] || "Lenguaje sin detectar";
  }
  if (snippetHighlight) snippetHighlight.innerHTML = highlightCode(code, detected);
  if (snippetGutter) {
    const lineCount = Math.max(1, code.split("\n").length);
    snippetGutter.textContent = Array.from({ length: lineCount }, (_, index) => String(index + 1)).join("\n");
  }
  alignEditorScroll();
}

function alignEditorScroll() {
  if (!snippetInput || !snippetHighlight || !snippetGutter) return;
  const offset = "translate(" + (-snippetInput.scrollLeft) + "px," + (-snippetInput.scrollTop) + "px)";
  snippetHighlight.style.transform = offset;
  snippetGutter.style.transform = "translateY(" + (-snippetInput.scrollTop) + "px)";
}

async function copyCode(value, description) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      const temporary = document.createElement("textarea");
      temporary.value = value;
      temporary.style.position = "fixed";
      temporary.style.opacity = "0";
      document.body.append(temporary);
      temporary.select();
      const copied = document.execCommand("copy");
      temporary.remove();
      if (!copied) throw new Error("El navegador no permitió copiar el código.");
    }
    setSnippetStatus(description + " copiado.", "success");
  } catch (error) {
    setSnippetStatus(error.message || "No se pudo copiar el código.", "error");
  }
}

async function loadSnippetFile(file) {
  if (!file) return;
  const allowed = /\.(?:js|mjs|cjs|jsx|ts|tsx|py|java|kt|kts|cs|go|rs|php|lua|html|htm|css|json)$/i;
  if (!allowed.test(file.name)) {
    setSnippetStatus("Elige un archivo de código con una extensión compatible.", "error");
    return;
  }
  if (file.size > 96 * 1024) {
    setSnippetStatus("El archivo supera el límite de 96 KB del editor.", "error");
    return;
  }
  try {
    snippetInput.value = await file.text();
    snippetFileName.value = file.name;
    snippetState.hasPreview = false;
    snippetState.outputCode = "";
    const bytes = new TextEncoder().encode(snippetInput.value).byteLength;
    document.querySelector("#snippet-length").textContent = bytes.toLocaleString() + " B / 96 KB";
    refreshCodeEditor();
    syncSnippetButton();
    setSnippetStatus("Archivo cargado localmente. Analízalo cuando esté listo.", "success");
    snippetInput.focus();
  } catch (error) {
    setSnippetStatus(error.message || "No se pudo leer el archivo.", "error");
  }
}

function setEditorExpanded(expanded) {
  snippetEditor.classList.toggle("expanded", expanded);
  document.body.classList.toggle("editor-open", expanded);
  snippetExpand.setAttribute("aria-pressed", String(expanded));
  snippetExpand.textContent = expanded ? "Cerrar editor (Esc)" : "Ampliar editor";
  if (expanded) snippetInput.focus();
}


function setStatus(message, kind = "") {
  uploadStatus.textContent = message;
  uploadStatus.className = "inline-status" + (kind ? " " + kind : "");
}

function syncAnalyzeButton() {
  analyzeButton.disabled = state.uploading || !state.file || !consent.checked;
  syncSnippetButton();
}

function syncSnippetButton() {
  const hasCode = Boolean(snippetInput.value.trim());
  const byteLength = new TextEncoder().encode(snippetInput.value).byteLength;
  snippetButton.disabled = !consent.checked || !hasCode || byteLength > 96 * 1024 || snippetState.busy;
  if (snippetProjectButton) {
    snippetProjectButton.disabled = !consent.checked || !hasCode || byteLength > MAX_SOURCE_FILE_BYTES || state.uploading;
  }
}

function refreshConsentHints() {
  const message = consent.checked
    ? "Confirmación activa: puedes enviar el ZIP, un archivo de código o un fragmento para análisis temporal."
    : "Activa esta confirmación para permitir el envío del ZIP, un archivo de código o un fragmento al análisis temporal.";
  const uploadHint = document.querySelector("#consent-hint");
  const snippetHint = document.querySelector("#snippet-consent-hint");
  if (uploadHint) uploadHint.textContent = message;
  if (snippetHint) snippetHint.textContent = message;
}

function setSnippetStatus(message, kind = "") {
  snippetStatus.textContent = message;
  snippetStatus.className = "inline-status" + (kind ? " " + kind : "");
}

function setBusy(busy, message) {
  state.uploading = Boolean(busy);
  analyzeButton.disabled = state.uploading || !state.file;
  analyzeButton.querySelector("span:first-child").textContent = busy ? "Analizando…" : "Analizar proyecto";
  if (message) setStatus(message);
  syncSnippetButton();
}

async function loadAvailableRoutes() {
  if (!availableRoutes) return;
  try {
    const response = await fetch("/api/routes", { headers: { "Accept": "application/json" } });
    const payload = await response.json();
    if (!response.ok || !Array.isArray(payload.routes)) {
      throw new Error(payload.error || "No se pudo cargar el catálogo de rutas.");
    }
    availableRoutes.replaceChildren();
    for (const route of payload.routes) {
      const card = document.createElement("article");
      card.className = "route-card";
      const head = document.createElement("div");
      head.className = "route-card-head";
      const title = document.createElement("strong");
      title.textContent = route.source + " → " + route.target;
      const status = document.createElement("span");
      status.className = "route-status";
      status.textContent = route.status === "available" ? "Ruta activa" : "En desarrollo";
      head.append(title, status);
      const description = document.createElement("p");
      description.textContent = route.description;
      const meta = document.createElement("p");
      meta.className = "route-meta";
      meta.textContent = (route.languages || []).join(" · ") + " — " + route.mode;
      card.append(head, description, meta);
      availableRoutes.append(card);
    }
    if (!payload.routes.length) {
      const empty = document.createElement("p");
      empty.className = "route-loading";
      empty.textContent = "Todavía no hay rutas publicadas para este destino.";
      availableRoutes.append(empty);
    }
  } catch (error) {
    availableRoutes.replaceChildren();
    const message = document.createElement("p");
    message.className = "route-loading";
    message.textContent = error.message || "No se pudo cargar el catálogo de rutas.";
    availableRoutes.append(message);
  }
}

function humanPlatform(value) {
  const names = { discord: "Discord", matador: "Matator", web: "Web estática", mixed: "Proyecto mixto", unknown: "No detectada" };
  return names[value] || value || "No detectada";
}

function addMetric(container, value, label) {
  const card = document.createElement("div");
  card.className = "metric-card";
  const number = document.createElement("div");
  number.className = "metric-value";
  number.textContent = String(value);
  const caption = document.createElement("div");
  caption.className = "metric-label";
  caption.textContent = label;
  card.append(number, caption);
  container.append(card);
}

function renderFeatures(features, sourcePlatform = "unknown") {
  const list = document.querySelector("#features-list");
  list.replaceChildren();
  document.querySelector("#feature-count").textContent = features.length + " detectadas";
  if (!features.length) {
    const empty = document.createElement("p");
    empty.className = "feature-detail";
    empty.textContent = sourcePlatform === "web"
      ? "Bridge reconoció un sitio web estático. No contiene funciones de bot migrables a Matator."
      : "No se encontraron patrones de compatibilidad conocidos. Comprueba que subiste la carpeta correcta y revisa el informe.";
    list.append(empty);
    return;
  }
  const statusNames = { partial: "Parcial", review: "Revisar", unsupported: "Sin soporte" };
  for (const feature of features) {
    const row = document.createElement("article");
    row.className = "feature-row";
    const content = document.createElement("div");
    const title = document.createElement("div");
    title.className = "feature-title";
    title.textContent = feature.label;
    const detail = document.createElement("div");
    detail.className = "feature-detail";
    detail.textContent = feature.note;
    const count = document.createElement("div");
    count.className = "feature-count";
    count.textContent = feature.occurrences + " coincidencias";
    content.append(title, detail, count);
    const pill = document.createElement("span");
    pill.className = "compat-pill " + feature.compatibility;
    pill.textContent = statusNames[feature.compatibility] || "Detectado";
    row.append(content, pill);
    list.append(row);
  }
}

function appendPatch(patch) {
  const card = document.createElement("article");
  card.className = "patch-card";
  const heading = document.createElement("div");
  heading.className = "patch-heading";
  const filename = document.createElement("strong");
  filename.textContent = patch.path;
  const badge = document.createElement("span");
  badge.textContent = patch.created ? "Nuevo archivo" : "Modificado";
  heading.append(filename, badge);
  const pre = document.createElement("pre");
  for (const line of patch.patch.split("\n")) {
    const span = document.createElement("span");
    span.textContent = line + "\n";
    if (line.startsWith("+") && !line.startsWith("+++")) span.className = "added";
    else if (line.startsWith("-") && !line.startsWith("---")) span.className = "removed";
    pre.append(span);
  }
  card.append(heading, pre);
  if (patch.truncated) {
    const note = document.createElement("div");
    note.className = "patch-truncated";
    note.textContent = "Vista previa recortada. El ZIP contiene el archivo completo.";
    card.append(note);
  }
  return card;
}

function renderPatches(patches) {
  const section = document.querySelector("#patches-section");
  const list = document.querySelector("#patches-list");
  list.replaceChildren();
  document.querySelector("#patch-count").textContent = patches.length + " archivos";
  for (const patch of patches) list.append(appendPatch(patch));
  section.hidden = patches.length === 0;
}

function renderProject(payload) {
  const analysis = payload.analysis;
  state.id = payload.id || state.id;
  state.analysis = analysis;
  state.prepared = Boolean(payload.prepared);
  state.expiresAt = payload.expires_at || state.expiresAt;
  if (state.id) sessionStorage.setItem("bixie-bridge-project", state.id);

  document.querySelector("#result-project-name").textContent = analysis.project?.name || "Proyecto analizado";
  const frameworks = (analysis.detected_frameworks || []).map(item => item.name).join(", ");
  document.querySelector("#result-summary").textContent =
    humanPlatform(analysis.source_platform) + " → " + humanPlatform(analysis.target_platform) +
    (frameworks ? " · " + frameworks : "") +
    (Object.keys(analysis.detected_file_types || {}).length
      ? " · Archivos: " + Object.entries(analysis.detected_file_types).map(([type, count]) => type + " " + count).join(", ")
      : "");
  document.querySelector("#result-status").textContent = state.prepared ? "Preparación lista" : "Analizado";

  const metrics = document.querySelector("#metrics-grid");
  metrics.replaceChildren();
  addMetric(metrics, analysis.scanned?.source_files || 0, "Archivos del proyecto revisados");
  addMetric(metrics, analysis.summary?.needs_review || 0, "Funciones para revisar");
  addMetric(metrics, analysis.summary?.currently_unsupported || 0, "Funciones sin soporte");

  renderFeatures(analysis.features || [], analysis.source_platform);
  const migrationTitle = document.querySelector("#migration-title");
  const migrationDescription = document.querySelector("#migration-description");

  if (state.prepared) {
    const pythonFacadePrepared = analysis.migration?.adapter === "python-discord-family-to-matador";
    migrationTitle.textContent = pythonFacadePrepared ? "Fachada Python preparada" : "Preparación aplicada";
    migrationDescription.textContent = pythonFacadePrepared
      ? "Se generaron el archivo de instalación, las instrucciones y la plantilla de entorno. El código fuente se conserva; la fachada cubre solo un subconjunto de las APIs originales."
      : "Se actualizaron las rutas de importación compatibles y el manifiesto. Revisa cada diff: todavía necesitas completar las APIs específicas y probar el proyecto en un entorno de pruebas.";
    prepareButton.disabled = true;
    prepareButton.textContent = "Adaptación preparada ✓";
    renderPatches(payload.patches || []);
    document.querySelector("#download-title").textContent = "Tu paquete preparado está listo";
    document.querySelector("#download-description").textContent = pythonFacadePrepared
      ? "Incluye las instrucciones Python, la dependencia de Bridge y BIXIE-BRIDGE-REPORT.json. Revisa la compatibilidad antes de ejecutarlo."
      : "Incluye los cambios revisados y BIXIE-BRIDGE-REPORT.json. Recuerda revisar dependencias y APIs específicas antes de ponerlo en producción.";
  } else if (payload.can_prepare) {
    const pythonRoute = analysis.detected_sdks?.discord_py === true;
    migrationTitle.textContent = pythonRoute ? "Preparación disponible · Python → Matator" : "Preparación disponible · Discord.js → Matator";
    migrationDescription.textContent = pythonRoute
      ? "Bridge prepara una fachada Python parcial para los SDK compatibles. Conserva el código original y señala las APIs que debes revisar."
      : "Bridge puede reescribir imports compatibles y actualizar package.json. No convierte todavía todas las llamadas de API ni ejecuta pruebas.";
    prepareButton.disabled = false;
    prepareButton.textContent = "Preparar adaptación →";
    renderPatches([]);
    document.querySelector("#download-title").textContent = "Tu proyecto ya fue analizado";
    document.querySelector("#download-description").textContent = "Puedes descargar una copia saneada con el informe o preparar primero los cambios compatibles.";
  } else {
    if (analysis.source_platform === "web") {
      migrationTitle.textContent = "Proyecto web estático detectado";
      migrationDescription.textContent = "Este proyecto contiene archivos HTML, CSS y JavaScript para navegador. Matator es una plataforma de bots, no un destino de alojamiento web: Bridge puede identificar y diagnosticar estos archivos, pero no convertir este sitio en un bot.";
    } else {
      migrationTitle.textContent = "Diagnóstico listo; traducción automática no disponible";
      migrationDescription.textContent = "Esta ruta todavía no tiene un convertidor automático completo. El informe señala qué funciones requieren un adaptador específico.";
    }
    prepareButton.disabled = true;
    prepareButton.textContent = "Ruta todavía no disponible";
    renderPatches([]);
    document.querySelector("#download-title").textContent = "Descarga una copia con el informe";
    document.querySelector("#download-description").textContent = "El ZIP conserva los archivos del proyecto excepto carpetas generadas y archivos de secretos conocidos.";
  }

  const omitted = payload.upload?.omitted_sensitive_or_generated_files ?? 0;
  if (omitted > 0) {
    document.querySelector("#download-description").textContent += " Se excluyeron " + omitted + " archivos sensibles o generados.";
  }
  document.querySelector("#expiry-label").textContent =
    state.expiresAt ? "Esta sesión se elimina automáticamente a las " + new Date(state.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + "." :
    "Esta sesión se eliminará automáticamente en 45 minutos.";
  results.hidden = false;
}

function showError(error) {
  setStatus(error?.message || "Ha ocurrido un error. Prueba de nuevo.", "error");
}

function renderSnippetPreview(payload) {
  const analysis = payload.analysis;
  const translation = payload.translation;
  document.querySelector("#snippet-preview-title").textContent =
    humanPlatform(analysis.source_platform) + " → " + humanPlatform(analysis.target_platform);
  const translationLabel = translation.mode === "compatibility-facade"
    ? "Fachada compatible"
    : translation.available ? "Traducción parcial" : "Solo diagnóstico";
  document.querySelector("#snippet-preview-status").textContent = translationLabel;
  if (payload.language?.id) refreshCodeEditor(payload.language.id);
  if (payload.analyzed_file_name && snippetFileName.value !== payload.analyzed_file_name) {
    snippetFileName.value = payload.analyzed_file_name;
  }
  document.querySelector("#snippet-preview-note").textContent = translation.note;
  const translationSteps = document.querySelector("#snippet-translation-steps");
  translationSteps.replaceChildren();
  if (Array.isArray(translation.steps) && translation.steps.length) {
    const heading = document.createElement("strong");
    heading.textContent = "Pasos para adaptar este código";
    const list = document.createElement("ol");
    for (const step of translation.steps) {
      const item = document.createElement("li");
      item.textContent = step;
      list.append(item);
    }
    translationSteps.append(heading, list);
    translationSteps.hidden = false;
  } else {
    translationSteps.hidden = true;
  }
  document.querySelector("#snippet-output-title").textContent =
    translation.mode === "compatibility-facade" ? "Código fuente · fachada Python"
      : translation.available ? "Código adaptado · vista previa" : "Código original · sin cambios";
  document.querySelector("#snippet-output-count").textContent =
    translation.replacements > 0 ? translation.replacements + " imports cambiados"
      : translation.mode === "compatibility-facade" ? "Sin reescritura · API compatible parcial" : "0 cambios aplicados";
  const language = payload.language?.id || snippetState.language || "unknown";
  const originalPreview = document.querySelector("#snippet-source-output");
  if (originalPreview) originalPreview.innerHTML = highlightCode(snippetInput.value, language);
  snippetState.outputCode = String(translation.code ?? "");
  document.querySelector("#snippet-output").innerHTML = highlightCode(snippetState.outputCode, language);

  const findings = document.querySelector("#snippet-findings");
  findings.replaceChildren();
  const features = analysis.features || [];
  if (!features.length) {
    const empty = document.createElement("p");
    empty.className = "feature-detail";
    empty.textContent = "No se encontraron patrones de compatibilidad conocidos en este fragmento.";
    findings.append(empty);
  } else {
    for (const feature of features) {
      const row = document.createElement("div");
      row.className = "snippet-finding";
      const label = document.createElement("strong");
      label.textContent = feature.label;
      const detail = document.createElement("span");
      detail.textContent = feature.occurrences + " coincidencias · " +
        (feature.compatibility === "partial" ? "parcial" :
          feature.compatibility === "unsupported" ? "sin soporte" : "requiere revisión");
      row.append(label, detail);
      findings.append(row);
    }
  }
  snippetPreview.hidden = false;
}

function scheduleSnippetPreview() {
  clearTimeout(snippetState.timer);
  snippetState.request += 1;
  snippetState.busy = false;
  snippetButton.querySelector("span:first-child").textContent = "Analizar código";
  syncSnippetButton();
  if (!snippetState.hasPreview || !consent.checked || !snippetInput.value.trim()) return;
  setSnippetStatus("Código actualizado; preparando una nueva vista previa…");
  snippetState.timer = setTimeout(() => void analyzeSnippet({ automatic: true }), 650);
}

async function analyzeSnippet({ automatic = false } = {}) {
  clearTimeout(snippetState.timer);
  if (!consent.checked) {
    setSnippetStatus("Confirma primero que tienes permiso y que retiraste los datos confidenciales.", "error");
    return;
  }
  const code = snippetInput.value;
  if (!code.trim()) {
    setSnippetStatus("Pega un fragmento de código antes de analizarlo.", "error");
    return;
  }
  if (new TextEncoder().encode(code).byteLength > 96 * 1024) {
    setSnippetStatus("El fragmento supera el límite de 96 KB.", "error");
    return;
  }

  const requestId = ++snippetState.request;
  snippetState.busy = true;
  syncSnippetButton();
  snippetButton.querySelector("span:first-child").textContent = automatic ? "Actualizando…" : "Analizando…";
  setSnippetStatus("Analizando el fragmento sin ejecutarlo…");
  try {
    const response = await fetch("/api/snippets/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        fileName: snippetFileName.value.trim() || "snippet.js",
        languageId: snippetLanguage?.value || "auto",
        targetPlatform: document.querySelector("#target-platform").value
      })
    });
    const payload = await response.json();
    if (requestId !== snippetState.request) return;
    if (!response.ok) throw new Error(payload.error || "No se pudo analizar el fragmento.");
    renderSnippetPreview(payload);
    snippetState.hasPreview = true;
    snippetState.lastCode = code;
    setSnippetStatus("Vista previa actualizada. Bridge no ejecutó el código.", "success");
  } catch (error) {
    if (requestId === snippetState.request) {
      setSnippetStatus(error?.message || "No se pudo analizar el fragmento.", "error");
    }
  } finally {
    if (requestId === snippetState.request) {
      snippetState.busy = false;
      snippetButton.querySelector("span:first-child").textContent = "Analizar código";
      syncSnippetButton();
    }
  }
}

function setSelectedFile(file) {
  if (!file) return;
  const isZip = /\.zip$/i.test(file.name);
  const isSourceFile = /\.(?:js|mjs|cjs|jsx|ts|tsx|py|java|kt|kts|cs|go|rs|php|lua|html|htm|css|json)$/i.test(file.name);
  if (!isZip && !isSourceFile) {
    state.file = null;
    fileTitle.textContent = "Arrastra un ZIP o archivo de código aquí";
    fileSubtitle.textContent = "o explora tus archivos";
    setStatus("Selecciona un ZIP o un archivo de código compatible.", "error");
    syncAnalyzeButton();
    return;
  }
  const maximumFileBytes = isZip ? MAX_UPLOAD_BYTES : MAX_SOURCE_FILE_BYTES;
  if (file.size > maximumFileBytes) {
    state.file = null;
    fileTitle.textContent = isZip ? "El ZIP supera los 25 MB" : "El código supera los 16 MB";
    fileSubtitle.textContent = isZip ? "Selecciona un ZIP más pequeño" : "Selecciona un archivo de código más pequeño";
    setStatus(isZip ? "El tamaño máximo del ZIP es 25 MB." : "El tamaño máximo de un archivo de código es 16 MB.", "error");
    syncAnalyzeButton();
    return;
  }
  state.file = file;
  fileTitle.textContent = file.name;
  fileSubtitle.textContent = (file.size / (1024 * 1024)).toFixed(2) + " MB · " + (isZip ? "proyecto ZIP" : "código individual") + " · listo para analizar";
  setStatus("");
  syncAnalyzeButton();
}

fileInput.addEventListener("change", () => setSelectedFile(fileInput.files?.[0]));
consent.addEventListener("change", () => {
  refreshConsentHints();
  syncAnalyzeButton();
  if (!consent.checked) {
    clearTimeout(snippetState.timer);
    snippetState.request += 1;
    setSnippetStatus("La vista previa automática está pausada hasta que confirmes el permiso.");
  } else if (snippetState.hasPreview && snippetState.lastCode !== snippetInput.value) {
    scheduleSnippetPreview();
  }
});
snippetInput.addEventListener("input", () => {
  const bytes = new TextEncoder().encode(snippetInput.value).byteLength;
  document.querySelector("#snippet-length").textContent =
    bytes.toLocaleString() + " B / 96 KB";
  refreshCodeEditor();
  syncSnippetButton();
  if (snippetState.hasPreview) scheduleSnippetPreview();
});
snippetOpenFile.addEventListener("click", () => snippetLocalFile.click());
snippetLocalFile.addEventListener("change", () => {
  void loadSnippetFile(snippetLocalFile.files?.[0]);
  snippetLocalFile.value = "";
});
snippetEditor.addEventListener("dragover", event => {
  if (!event.dataTransfer?.types?.includes("Files")) return;
  event.preventDefault();
  snippetEditor.classList.add("file-drop");
});
snippetEditor.addEventListener("dragleave", event => {
  if (!snippetEditor.contains(event.relatedTarget)) snippetEditor.classList.remove("file-drop");
});
snippetEditor.addEventListener("drop", event => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  snippetEditor.classList.remove("file-drop");
  void loadSnippetFile(file);
});
snippetInput.addEventListener("keydown", event => {
  if (event.key === "Tab") {
    event.preventDefault();
    const start = snippetInput.selectionStart;
    const end = snippetInput.selectionEnd;
    const value = snippetInput.value;
    if (start === end) {
      snippetInput.setRangeText("  ", start, end, "end");
    } else {
      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const nextLine = value.indexOf("\n", end);
      const lineEnd = nextLine < 0 ? value.length : nextLine;
      const selected = value.slice(lineStart, lineEnd);
      const updated = event.shiftKey
        ? selected.replace(/^(?: {1,2}|\t)/gm, "")
        : selected.replace(/^/gm, "  ");
      snippetInput.setRangeText(updated, lineStart, lineEnd, "select");
    }
    snippetInput.dispatchEvent(new Event("input", { bubbles: true }));
  } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    void analyzeSnippet();
  }
});

snippetInput.addEventListener("scroll", alignEditorScroll, { passive: true });
snippetExpand.addEventListener("click", () => {
  setEditorExpanded(!snippetEditor.classList.contains("expanded"));
});
window.addEventListener("keydown", event => {
  if (event.key === "Escape" && snippetEditor.classList.contains("expanded")) {
    setEditorExpanded(false);
  }
});
document.querySelector("#snippet-copy-source").addEventListener("click", () => {
  void copyCode(snippetInput.value, "Código original");
});
document.querySelector("#snippet-copy-output").addEventListener("click", () => {
  if (!snippetState.outputCode) {
    setSnippetStatus("Primero analiza el código para generar una vista previa.", "error");
    return;
  }
  void copyCode(snippetState.outputCode, "Código de destino");
});
refreshCodeEditor();
snippetFileName.addEventListener("change", () => {
  refreshCodeEditor();
  if (snippetState.hasPreview) scheduleSnippetPreview();
});
snippetLanguage?.addEventListener("change", () => {
  refreshCodeEditor();
  if (snippetState.hasPreview) scheduleSnippetPreview();
});
snippetProjectButton?.addEventListener("click", () => {
  if (!consent.checked) {
    setStatus("Confirma primero que tienes permiso para analizar este código.", "error");
    return;
  }
  const code = snippetInput.value;
  if (!code.trim()) {
    setStatus("Pega código antes de enviarlo como proyecto.", "error");
    return;
  }
  if (new TextEncoder().encode(code).byteLength > MAX_SOURCE_FILE_BYTES) {
    setStatus("El código supera el límite de 16 MB para un archivo de proyecto.", "error");
    return;
  }
  const extensions = {
    javascript: ".js", jsx: ".jsx", typescript: ".ts", tsx: ".tsx", python: ".py",
    java: ".java", kotlin: ".kt", csharp: ".cs", go: ".go", rust: ".rs",
    php: ".php", lua: ".lua", html: ".html", css: ".css", json: ".json"
  };
  const detected = quickDetectLanguage(code);
  const language = detected === "unknown" ? "javascript" : detected;
  const extension = extensions[language] || ".js";
  const rawName = snippetFileName.value.trim() || "snippet";
  const stem = rawName.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._-]/g, "-") || "snippet";
  const file = new File([code], stem + extension, { type: "text/plain" });
  setSelectedFile(file);
  if (!state.file) return;
  setSnippetStatus("Código preparado como archivo de proyecto. Se abrirá el análisis completo.", "success");
  form.requestSubmit();
});
document.querySelector("#target-platform").addEventListener("change", () => {
  if (snippetState.hasPreview) scheduleSnippetPreview();
});
snippetButton.addEventListener("click", () => void analyzeSnippet());

for (const eventName of ["dragenter", "dragover"]) {
  dropzone.addEventListener(eventName, event => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  dropzone.addEventListener(eventName, event => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
  });
}
dropzone.addEventListener("drop", event => {
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInput.files = transfer.files;
    setSelectedFile(file);
  }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (state.uploading) return;
  if (!state.file) {
    setStatus("Selecciona un ZIP o un archivo de código antes de analizar.", "error");
    return;
  }
  if (!consent.checked) {
    setStatus("Confirma que tienes permiso y que retiraste los datos confidenciales.", "error");
    return;
  }
  results.hidden = true;
  setBusy(true, "Enviando y analizando el proyecto…");
  const data = new FormData();
  data.append("project", state.file, state.file.name);
  data.append("targetPlatform", document.querySelector("#target-platform").value);

  try {
    const response = await fetch("/api/projects", { method: "POST", body: data });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "No se pudo analizar el ZIP.");
    renderProject(payload);
    setStatus("Análisis terminado. No se ejecutó ningún archivo del proyecto.", "success");
    results.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    showError(error);
  } finally {
    setBusy(false);
  }
});

prepareButton.addEventListener("click", async () => {
  if (!state.id || prepareButton.disabled) return;
  prepareButton.disabled = true;
  prepareButton.textContent = "Preparando…";
  try {
    const response = await fetch("/api/projects/" + state.id + "/prepare", { method: "POST" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "No se pudo preparar la adaptación.");
    const refreshed = await fetch("/api/projects/" + state.id);
    const project = await refreshed.json();
    if (!refreshed.ok) throw new Error(project.error || "No se pudo cargar el informe actualizado.");
    renderProject(project);
    setStatus("Preparación completada. Revisa los diffs antes de descargar.", "success");
  } catch (error) {
    showError(error);
    prepareButton.disabled = false;
    prepareButton.textContent = "Reintentar preparación";
  }
});

downloadButton.addEventListener("click", () => {
  if (!state.id) {
    setStatus("Analiza un proyecto o archivo de código antes de descargarlo.", "error");
    return;
  }
  window.location.assign("/api/projects/" + state.id + "/download");
});

deleteButton.addEventListener("click", async () => {
  if (!state.id) {
    setStatus("No hay una sesión de proyecto para eliminar.", "error");
    return;
  }
  deleteButton.disabled = true;
  try {
    const response = await fetch("/api/projects/" + state.id, { method: "DELETE" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "No se pudo eliminar la sesión.");
    sessionStorage.removeItem("bixie-bridge-project");
    state.id = null;
    state.analysis = null;
    state.prepared = false;
    state.expiresAt = null;
    results.hidden = true;
    setStatus("Proyecto eliminado de la sesión.", "success");
  } catch (error) {
    setStatus(error.message || "No se pudo eliminar el proyecto.", "error");
  } finally {
    deleteButton.disabled = false;
  }
});

async function restoreSession() {
  const id = sessionStorage.getItem("bixie-bridge-project");
  if (!id || !/^[a-f0-9]{64}$/.test(id)) return;
  try {
    const response = await fetch("/api/projects/" + id);
    const payload = await response.json();
    if (!response.ok) {
      sessionStorage.removeItem("bixie-bridge-project");
      return;
    }
    renderProject(payload);
  } catch {
    sessionStorage.removeItem("bixie-bridge-project");
  }
}

refreshConsentHints();
syncAnalyzeButton();
syncSnippetButton();
void loadAvailableRoutes();
void restoreSession();
