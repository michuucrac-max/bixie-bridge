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
const state = { file: null, id: null, analysis: null, prepared: false, expiresAt: null };
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function setStatus(message, kind = "") {
  uploadStatus.textContent = message;
  uploadStatus.className = "inline-status" + (kind ? " " + kind : "");
}

function syncAnalyzeButton() {
  analyzeButton.disabled = !state.file || !consent.checked;
}

function setBusy(busy, message) {
  analyzeButton.disabled = busy || !state.file || !consent.checked;
  analyzeButton.querySelector("span:first-child").textContent = busy ? "Analizando…" : "Analizar proyecto";
  if (message) setStatus(message);
}

function humanPlatform(value) {
  const names = { discord: "Discord", matador: "Matator", mixed: "Varios SDK", unknown: "No detectada" };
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

function renderFeatures(features) {
  const list = document.querySelector("#features-list");
  list.replaceChildren();
  document.querySelector("#feature-count").textContent = features.length + " detectadas";
  if (!features.length) {
    const empty = document.createElement("p");
    empty.className = "feature-detail";
    empty.textContent = "No se encontraron patrones de compatibilidad conocidos. Comprueba que subiste la carpeta correcta y revisa el informe.";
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
    (frameworks ? " · " + frameworks : "");
  document.querySelector("#result-status").textContent = state.prepared ? "Preparación lista" : "Analizado";

  const metrics = document.querySelector("#metrics-grid");
  metrics.replaceChildren();
  addMetric(metrics, analysis.scanned?.source_files || 0, "Archivos de código revisados");
  addMetric(metrics, analysis.summary?.needs_review || 0, "Funciones para revisar");
  addMetric(metrics, analysis.summary?.currently_unsupported || 0, "Funciones sin soporte");

  renderFeatures(analysis.features || []);
  const migrationTitle = document.querySelector("#migration-title");
  const migrationDescription = document.querySelector("#migration-description");

  if (state.prepared) {
    migrationTitle.textContent = "Preparación aplicada";
    migrationDescription.textContent = "Se actualizaron las rutas de importación compatibles y el manifiesto. Revisa cada diff: todavía necesitas completar las APIs específicas y probar el proyecto en un entorno de pruebas.";
    prepareButton.disabled = true;
    prepareButton.textContent = "Adaptación preparada ✓";
    renderPatches(payload.patches || []);
    document.querySelector("#download-title").textContent = "Tu paquete preparado está listo";
    document.querySelector("#download-description").textContent = "Incluye los cambios revisados y BIXIE-BRIDGE-REPORT.json. Recuerda revisar dependencias y APIs específicas antes de ponerlo en producción.";
  } else if (payload.can_prepare) {
    migrationTitle.textContent = "Preparación disponible · Discord.js → Matator";
    migrationDescription.textContent = "Bridge puede reescribir imports compatibles y actualizar package.json. No convierte todavía todas las llamadas de API ni ejecuta pruebas.";
    prepareButton.disabled = false;
    prepareButton.textContent = "Preparar adaptación →";
    renderPatches([]);
    document.querySelector("#download-title").textContent = "Tu proyecto ya fue analizado";
    document.querySelector("#download-description").textContent = "Puedes descargar una copia saneada con el informe o preparar primero los cambios compatibles.";
  } else {
    migrationTitle.textContent = "Diagnóstico listo; traducción automática no disponible";
    migrationDescription.textContent = "Esta ruta todavía no tiene un convertidor automático completo. El informe señala qué funciones requieren un adaptador específico.";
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

function setSelectedFile(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".zip")) {
    state.file = null;
    fileTitle.textContent = "Arrastra tu proyecto aquí";
    fileSubtitle.textContent = "o explora tus archivos";
    setStatus("Selecciona un archivo .zip.", "error");
    syncAnalyzeButton();
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    state.file = null;
    fileTitle.textContent = "El archivo supera los 25 MB";
    fileSubtitle.textContent = "Selecciona un ZIP más pequeño";
    setStatus("El tamaño máximo es 25 MB.", "error");
    syncAnalyzeButton();
    return;
  }
  state.file = file;
  fileTitle.textContent = file.name;
  fileSubtitle.textContent = (file.size / (1024 * 1024)).toFixed(2) + " MB · listo para analizar";
  setStatus("");
  syncAnalyzeButton();
}

fileInput.addEventListener("change", () => setSelectedFile(fileInput.files?.[0]));
consent.addEventListener("change", syncAnalyzeButton);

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
  if (!state.file || !consent.checked) return;
  results.hidden = true;
  setBusy(true, "Subiendo y analizando el proyecto…");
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
  if (!state.id) return;
  window.location.assign("/api/projects/" + state.id + "/download");
});

deleteButton.addEventListener("click", async () => {
  if (!state.id) return;
  deleteButton.disabled = true;
  try {
    await fetch("/api/projects/" + state.id, { method: "DELETE" });
  } catch {}
  sessionStorage.removeItem("bixie-bridge-project");
  state.id = null;
  state.analysis = null;
  state.prepared = false;
  state.expiresAt = null;
  results.hidden = true;
  deleteButton.disabled = false;
  setStatus("Proyecto eliminado de la sesión.", "success");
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

syncAnalyzeButton();
void restoreSession();
