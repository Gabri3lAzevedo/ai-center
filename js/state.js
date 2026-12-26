import {
  APP_VERSION,
  MAX_IMPORT_BYTES,
  MAX_PROMPT_LENGTH,
  getUtf8ByteLength,
  sanitizeCatalog,
  validateTool,
  slugify,
  normalizeLayout,
  generateUniqueId,
} from "./utils.js";

const STORAGE_KEY = "ai_center_state_v1";
const STORAGE_BACKUP_KEY = "ai_center_state_v1_backup";
const REPO_FETCH_TIMEOUT_MS = 5000;

let defaultCatalog = null;
let loadedFromOfflineCache = false;
let state = {
  version: "",
  categories: [],
  tools: [],
  workspaces: [],
  prompts: [],
  tombstones: {
    tools: [],
    workspaces: [],
    prompts: [],
  },
};

const listeners = new Set();
const storageErrorListeners = new Set();
const offlineListeners = new Set();

function notify(meta = null) {
  for (const fn of listeners) fn(state, meta);
}

function notifyStorageError(err) {
  for (const fn of storageErrorListeners) fn(err);
}

function notifyOffline() {
  for (const fn of offlineListeners) fn();
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function onStorageError(fn) {
  storageErrorListeners.add(fn);
  return () => storageErrorListeners.delete(fn);
}

export function onOfflineSyncFail(fn) {
  offlineListeners.add(fn);
  return () => offlineListeners.delete(fn);
}

export function getState() {
  return state;
}

export function getToolsMap() {
  return new Map(state.tools.map((t) => [t.id, t]));
}

export function wasLoadedOffline() {
  return loadedFromOfflineCache;
}

export function canResetToDefaults() {
  return Boolean(defaultCatalog);
}

function normalizeTombstones(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    tools: Array.isArray(src.tools) ? Array.from(new Set(src.tools.map(String))) : [],
    workspaces: Array.isArray(src.workspaces) ? Array.from(new Set(src.workspaces.map(String))) : [],
    prompts: Array.isArray(src.prompts) ? Array.from(new Set(src.prompts.map(String))) : [],
  };
}

function safeSaveToStorage(payload) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao persistir em localStorage:", err);
    notifyStorageError(err);
    return false;
  }
}

function persistState() {
  const saved = safeSaveToStorage(state);
  notify();
  return saved;
}

function compareSemver(a = "0.0.0", b = "0.0.0") {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

const MIGRATIONS = [
  {
    version: "2.3.0",
    apply(merged, repo) {
      let changed = false;
      const repoAg = (repo.tools || []).find((t) => t.id === "antigravity");
      const savedAg = (merged.tools || []).find((t) => t.id === "antigravity");
      if (repoAg && savedAg && repoAg.isDesktopApp === false) {
        if (savedAg.isDesktopApp !== false || savedAg.protocolUrl) {
          savedAg.isDesktopApp = false;
          delete savedAg.protocolUrl;
          savedAg.description = repoAg.description;
          changed = true;
        }
      }
      return changed;
    },
  },
];

function mergeRepoUpdates(saved, repo) {
  const merged = structuredClone(saved);
  merged.tombstones = normalizeTombstones(merged.tombstones);
  let changed = false;

  const isUpgrade = compareSemver(repo.version, merged.version) > 0;
  const deletedToolSet = new Set(merged.tombstones.tools);
  const deletedWsSet = new Set(merged.tombstones.workspaces);
  const deletedPrSet = new Set(merged.tombstones.prompts);

  const repoCatsById = new Map((repo.categories || []).map((c) => [c.id, c]));
  const catIds = new Set();
  merged.categories = (merged.categories || []).map((c) => {
    catIds.add(c.id);
    const repoCat = repoCatsById.get(c.id);
    if (repoCat && repoCat.icon && (isUpgrade || !c.icon) && c.icon !== repoCat.icon) {
      changed = true;
      return { ...c, icon: repoCat.icon };
    }
    return c;
  });

  for (const cat of repo.categories || []) {
    if (!catIds.has(cat.id)) {
      merged.categories.push(structuredClone(cat));
      catIds.add(cat.id);
      changed = true;
    }
  }

  const repoToolsById = new Map((repo.tools || []).map((t) => [t.id, t]));
  const existingToolIds = new Set();

  merged.tools = (merged.tools || []).map((t) => {
    existingToolIds.add(t.id);
    const repoMatch = repoToolsById.get(t.id);
    if (!repoMatch) return t;
    const patched = { ...t };
    // Nunca sobrescreve um logotipo editado manualmente pelo utilizador
    if (!patched.customLogo && repoMatch.logo && patched.logo !== repoMatch.logo) {
      patched.logo = repoMatch.logo;
      changed = true;
    }
    if (!patched.icon && repoMatch.icon) { patched.icon = repoMatch.icon; changed = true; }
    if (!patched.bannerBg && repoMatch.bannerBg) { patched.bannerBg = repoMatch.bannerBg; changed = true; }
    if (!patched.protocolUrl && repoMatch.protocolUrl) { patched.protocolUrl = repoMatch.protocolUrl; changed = true; }
    if (patched.isDesktopApp === undefined && repoMatch.isDesktopApp) { patched.isDesktopApp = true; changed = true; }
    return patched;
  });

  for (const repoTool of repo.tools || []) {
    if (!existingToolIds.has(repoTool.id) && !deletedToolSet.has(repoTool.id)) {
      merged.tools.push(structuredClone(repoTool));
      existingToolIds.add(repoTool.id);
      changed = true;
    }
  }

  const existingWsIds = new Set((merged.workspaces || []).map((w) => w.id));
  for (const repoWs of repo.workspaces || []) {
    if (!existingWsIds.has(repoWs.id) && !deletedWsSet.has(repoWs.id)) {
      const validIds = (repoWs.toolIds || []).filter((tid) => existingToolIds.has(tid));
      if (validIds.length) {
        merged.workspaces.push({ ...structuredClone(repoWs), toolIds: validIds });
        existingWsIds.add(repoWs.id);
        changed = true;
      }
    }
  }

  const existingPrIds = new Set((merged.prompts || []).map((p) => p.id));
  for (const repoPr of repo.prompts || []) {
    if (!existingPrIds.has(repoPr.id) && !deletedPrSet.has(repoPr.id)) {
      const copy = structuredClone(repoPr);
      if (copy.defaultToolId && !existingToolIds.has(copy.defaultToolId)) {
        copy.defaultToolId = "";
      }
      merged.prompts.push(copy);
      existingPrIds.add(copy.id);
      changed = true;
    }
  }

  for (const migration of MIGRATIONS) {
    if (
      compareSemver(migration.version, merged.version) > 0 &&
      compareSemver(repo.version, migration.version) >= 0
    ) {
      if (migration.apply(merged, repo)) changed = true;
    }
  }

  if (isUpgrade) {
    merged.version = repo.version;
    changed = true;
  }

  return { merged, changed };
}

function readCachedState() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const { catalog } = sanitizeCatalog(parsed, { strict: false });
    return {
      ...catalog,
      tombstones: normalizeTombstones(parsed.tombstones),
    };
  } catch (err) {
    console.warn("[AI Center] Cache local corrompida; a guardar backup antes de recuperar.", err);
    if (raw) {
      try {
        localStorage.setItem(STORAGE_BACKUP_KEY, raw);
      } catch {
        // ignora se storage cheio
      }
    }
    return null;
  }
}

async function fetchRepoCatalog(timeoutMs = REPO_FETCH_TIMEOUT_MS) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch("data/catalog.json", {
      cache: "no-store",
      signal: controller?.signal,
    });
    if (!response.ok) {
      throw new Error(`Falha ao carregar data/catalog.json (${response.status})`);
    }
    const rawRepo = await response.json();
    const { catalog } = sanitizeCatalog(rawRepo, { strict: false });
    return catalog;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Arranque Stale-While-Revalidate:
 * - Se existir cache local, renderiza de imediato e sincroniza com o repositório em background.
 * - Sem cache local, aguarda o fetch inicial com timeout.
 */
export async function initState() {
  loadedFromOfflineCache = false;
  const cached = readCachedState();

  if (cached) {
    state = cached;
    notify();

    fetchRepoCatalog()
      .then((repoCatalog) => {
        defaultCatalog = repoCatalog;
        const { merged, changed } = mergeRepoUpdates(state, defaultCatalog);
        if (changed) {
          state = merged;
          safeSaveToStorage(state);
          notify();
        }
      })
      .catch(() => {
        loadedFromOfflineCache = true;
        notifyOffline();
      });

    return state;
  }

  defaultCatalog = await fetchRepoCatalog();
  state = {
    ...structuredClone(defaultCatalog),
    tombstones: { tools: [], workspaces: [], prompts: [] },
  };
  notify();
  return state;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    const synced = readCachedState();
    if (synced) {
      state = synced;
      notify({ source: "storage" });
    }
  });
}

export function resetToDefaults() {
  if (!defaultCatalog) return false;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignora
  }
  state = {
    ...structuredClone(defaultCatalog),
    tombstones: { tools: [], workspaces: [], prompts: [] },
  };
  notify();
  return true;
}

export function exportCatalogObject() {
  const cleanTools = state.tools.map((t) => {
    const { customLogo: _cl, shortcut: _sc, ...rest } = t;
    return rest;
  });
  return {
    version: state.version || defaultCatalog?.version || APP_VERSION,
    categories: structuredClone(state.categories),
    tools: structuredClone(cleanTools),
    workspaces: structuredClone(state.workspaces),
    prompts: structuredClone(state.prompts),
  };
}

export function exportCatalogJson() {
  return JSON.stringify(exportCatalogObject(), null, 2);
}

export function previewImportCatalogJson(rawInput) {
  let parsed;
  if (rawInput && typeof rawInput === "object") {
    parsed = rawInput;
  } else {
    if (typeof rawInput !== "string" || !rawInput.trim()) {
      throw new Error("Ficheiro JSON vazio.");
    }
    if (getUtf8ByteLength(rawInput) > MAX_IMPORT_BYTES) {
      throw new Error("Ficheiro demasiado grande (máximo permitido: 2 MB).");
    }
    parsed = JSON.parse(rawInput);
  }
  const { catalog, discarded } = sanitizeCatalog(parsed, { strict: true });
  const desktopProtocols = catalog.tools
    .filter((t) => Boolean(t.protocolUrl))
    .map((t) => ({ name: t.name, protocolUrl: t.protocolUrl }));
  return { catalog, discarded, desktopProtocols };
}

export function commitImportedCatalog(catalog) {
  const imported = structuredClone(catalog);
  const importedToolIds = new Set((imported.tools || []).map((t) => t.id));
  const importedWsIds = new Set((imported.workspaces || []).map((w) => w.id));
  const importedPrIds = new Set((imported.prompts || []).map((p) => p.id));
  const prevTomb = normalizeTombstones(state.tombstones);
  const nextToolsTomb = new Set(prevTomb.tools.filter((id) => !importedToolIds.has(id)));
  const nextWsTomb = new Set(prevTomb.workspaces.filter((id) => !importedWsIds.has(id)));
  const nextPrTomb = new Set(prevTomb.prompts.filter((id) => !importedPrIds.has(id)));
  if (defaultCatalog) {
    for (const t of defaultCatalog.tools || []) {
      if (!importedToolIds.has(t.id)) nextToolsTomb.add(t.id);
    }
    for (const w of defaultCatalog.workspaces || []) {
      if (!importedWsIds.has(w.id)) nextWsTomb.add(w.id);
    }
    for (const p of defaultCatalog.prompts || []) {
      if (!importedPrIds.has(p.id)) nextPrTomb.add(p.id);
    }
  }
  state = {
    ...imported,
    tombstones: {
      tools: Array.from(nextToolsTomb),
      workspaces: Array.from(nextWsTomb),
      prompts: Array.from(nextPrTomb),
    },
  };
  return persistState();
}

function reorderVisibleSubset(list, newVisibleIds) {
  if (!Array.isArray(list) || !Array.isArray(newVisibleIds) || newVisibleIds.length < 2) return null;
  const byId = new Map(list.map((item) => [item.id, item]));
  const orderedSubset = Array.from(new Set(newVisibleIds.map(String))).filter((id) => byId.has(id));
  if (orderedSubset.length < 2) return null;
  const visibleSet = new Set(orderedSubset);
  const matchedCount = list.reduce((acc, item) => acc + (visibleSet.has(item.id) ? 1 : 0), 0);
  if (orderedSubset.length !== matchedCount) return null;
  let cursor = 0;
  return list.map((item) => {
    if (!visibleSet.has(item.id)) return item;
    const replacement = byId.get(orderedSubset[cursor]);
    cursor += 1;
    return replacement || item;
  });
}

export function applyVisibleToolOrder(newVisibleIds) {
  const next = reorderVisibleSubset(state.tools, newVisibleIds);
  if (!next) return false;
  state.tools = next;
  return persistState();
}

export function applyVisibleWorkspaceOrder(newVisibleIds) {
  const next = reorderVisibleSubset(state.workspaces, newVisibleIds);
  if (!next) return false;
  state.workspaces = next;
  return persistState();
}

export function applyVisiblePromptOrder(newVisibleIds) {
  const next = reorderVisibleSubset(state.prompts, newVisibleIds);
  if (!next) return false;
  state.prompts = next;
  return persistState();
}

export function upsertTool(rawTool) {
  const validCategoryIds = new Set(state.categories.map((c) => c.id));
  const defaultCategoryId = state.categories[0]?.id || "llm";
  const idx = rawTool.id ? state.tools.findIndex((t) => t.id === rawTool.id) : -1;
  const existing = idx >= 0 ? state.tools[idx] : null;

  const cleanTool = validateTool(rawTool, {
    validCategoryIds,
    defaultCategoryId,
    strict: true,
    existingTool: existing,
  });

  if (existing) {
    if ((cleanTool.logo || "") !== (existing.logo || "")) {
      cleanTool.customLogo = true;
    } else if (existing.customLogo) {
      cleanTool.customLogo = true;
    }
    state.tools[idx] = cleanTool;
  } else {
    if (cleanTool.logo) cleanTool.customLogo = true;
    state.tools.push(cleanTool);
    state.tombstones.tools = state.tombstones.tools.filter((id) => id !== cleanTool.id);
  }
  return persistState();
}

export function batchPatchTools(patchesById) {
  if (!(patchesById instanceof Map) || patchesById.size === 0) return false;
  const validCategoryIds = new Set(state.categories.map((c) => c.id));
  const defaultCategoryId = state.categories[0]?.id || "llm";
  let changed = false;
  state.tools = state.tools.map((tool) => {
    const patch = patchesById.get(tool.id);
    if (!patch) return tool;
    const clean = validateTool(
      { ...tool, ...patch },
      { validCategoryIds, defaultCategoryId, strict: false, existingTool: tool }
    );
    if (!clean) return tool;
    if (tool.customLogo) clean.customLogo = true;
    changed = true;
    return clean;
  });
  return changed ? persistState() : false;
}

export function togglePinTool(toolId) {
  const tool = state.tools.find((t) => t.id === toolId);
  if (!tool) return false;
  tool.pinned = !tool.pinned;
  return persistState();
}

export function deleteTool(toolId) {
  state.tools = state.tools.filter((t) => t.id !== toolId);
  state.workspaces = state.workspaces.map((ws) => ({
    ...ws,
    toolIds: ws.toolIds.filter((id) => id !== toolId),
  }));
  state.prompts = state.prompts.map((p) =>
    p.defaultToolId === toolId ? { ...p, defaultToolId: "" } : p
  );
  if (!state.tombstones.tools.includes(toolId)) {
    state.tombstones.tools.push(toolId);
  }
  return persistState();
}

export function upsertWorkspace(ws) {
  const name = String(ws?.name || "").trim();
  if (!name) {
    throw new Error("Nome do workspace é obrigatório.");
  }

  const toolSet = new Set(state.tools.map((t) => t.id));
  const cleanIds = Array.from(new Set((ws.toolIds || []).map(String).filter((id) => toolSet.has(id))));
  if (!cleanIds.length) {
    throw new Error("Seleciona pelo menos uma ferramenta válida para o workspace.");
  }

  const idx = ws.id ? state.workspaces.findIndex((w) => w.id === ws.id) : -1;
  const nextWs = {
    id: idx >= 0 ? state.workspaces[idx].id : ws.id || generateUniqueId(`ws-${slugify(name)}`),
    name,
    description: String(ws.description || "").trim(),
    layout: normalizeLayout(ws.layout, "split-50"),
    toolIds: cleanIds,
  };

  if (idx >= 0) {
    state.workspaces[idx] = nextWs;
  } else {
    state.workspaces.push(nextWs);
    state.tombstones.workspaces = state.tombstones.workspaces.filter((id) => id !== nextWs.id);
  }
  return persistState();
}

export function deleteWorkspace(wsId) {
  state.workspaces = state.workspaces.filter((w) => w.id !== wsId);
  if (!state.tombstones.workspaces.includes(wsId)) {
    state.tombstones.workspaces.push(wsId);
  }
  return persistState();
}

export function upsertPrompt(prompt) {
  const title = String(prompt?.title || "").trim();
  const content = String(prompt?.content || "").trim();
  if (!title) {
    throw new Error("Título do prompt é obrigatório.");
  }
  if (!content) {
    throw new Error("Texto do prompt é obrigatório.");
  }
  if (content.length > MAX_PROMPT_LENGTH) {
    throw new Error(`O prompt excede o limite de ${MAX_PROMPT_LENGTH} caracteres.`);
  }

  const toolSet = new Set(state.tools.map((t) => t.id));
  const defaultToolId =
    prompt.defaultToolId && toolSet.has(prompt.defaultToolId) ? prompt.defaultToolId : "";
  const idx = prompt.id ? state.prompts.findIndex((p) => p.id === prompt.id) : -1;
  const nextPrompt = {
    id: idx >= 0 ? state.prompts[idx].id : prompt.id || generateUniqueId(`pr-${slugify(title)}`),
    title,
    category: String(prompt.category || "Geral").trim() || "Geral",
    defaultToolId,
    content,
    pinned: Boolean(prompt.pinned),
  };

  if (idx >= 0) {
    state.prompts[idx] = nextPrompt;
  } else {
    state.prompts.push(nextPrompt);
    state.tombstones.prompts = state.tombstones.prompts.filter((id) => id !== nextPrompt.id);
  }
  return persistState();
}

export function togglePinPrompt(promptId) {
  const p = state.prompts.find((item) => item.id === promptId);
  if (!p) return false;
  p.pinned = !p.pinned;
  return persistState();
}

export function duplicatePrompt(promptId) {
  const orig = state.prompts.find((item) => item.id === promptId);
  if (!orig) return null;
  const copy = {
    ...structuredClone(orig),
    id: generateUniqueId(`pr-${slugify(orig.title)}`),
    title: `${orig.title} (Cópia)`,
    pinned: false,
  };
  const idx = state.prompts.findIndex((item) => item.id === promptId);
  state.prompts.splice(idx + 1, 0, copy);
  persistState();
  return copy;
}

export function deletePrompt(promptId) {
  state.prompts = state.prompts.filter((p) => p.id !== promptId);
  if (!state.tombstones.prompts.includes(promptId)) {
    state.tombstones.prompts.push(promptId);
  }
  return persistState();
}
