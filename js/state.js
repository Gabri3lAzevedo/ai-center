import {
  TOP_SHORTCUT_KEYS,
  sanitizeCatalog,
  slugify,
  isSafeWebUrl,
  isSafeDesktopProtocol,
  isSafeAssetPath,
  sanitizeCssColor,
  normalizeLayout,
} from "./utils.js";

const STORAGE_KEY = "ai_center_state_v1";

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

function notify() {
  for (const fn of listeners) fn(state);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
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

function normalizeTombstones(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    tools: Array.isArray(src.tools) ? Array.from(new Set(src.tools.map(String))) : [],
    workspaces: Array.isArray(src.workspaces) ? Array.from(new Set(src.workspaces.map(String))) : [],
    prompts: Array.isArray(src.prompts) ? Array.from(new Set(src.prompts.map(String))) : [],
  };
}

function syncTopShortcuts(tools) {
  let changed = false;
  (tools || []).forEach((tool, idx) => {
    const expected = idx < TOP_SHORTCUT_KEYS.length ? TOP_SHORTCUT_KEYS[idx] : "";
    if ((tool.shortcut || "") !== expected) {
      tool.shortcut = expected;
      changed = true;
    }
  });
  return changed;
}

function safeSaveToStorage(payload) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao persistir em localStorage:", err);
    return false;
  }
}

function persistState() {
  syncTopShortcuts(state.tools);
  safeSaveToStorage(state);
  notify();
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
    if (repoMatch.logo && patched.logo !== repoMatch.logo) {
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
    if (compareSemver(migration.version, merged.version) > 0 && compareSemver(repo.version, migration.version) >= 0) {
      if (migration.apply(merged, repo)) changed = true;
    }
  }

  if (syncTopShortcuts(merged.tools)) {
    changed = true;
  }

  if (merged.version !== repo.version) {
    merged.version = repo.version;
    changed = true;
  }

  return { merged, changed };
}

function readCachedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const clean = sanitizeCatalog(parsed, { strict: false });
    return {
      ...clean,
      tombstones: normalizeTombstones(parsed.tombstones),
    };
  } catch {
    return null;
  }
}

export async function initState() {
  loadedFromOfflineCache = false;
  const cached = readCachedState();

  try {
    const response = await fetch("data/catalog.json", { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Falha ao carregar data/catalog.json (${response.status})`);
    }
    const rawRepo = await response.json();
    defaultCatalog = sanitizeCatalog(rawRepo, { strict: false });
    syncTopShortcuts(defaultCatalog.tools);
  } catch (networkErr) {
    if (cached) {
      loadedFromOfflineCache = true;
      state = cached;
      syncTopShortcuts(state.tools);
      notify();
      return state;
    }
    throw networkErr;
  }

  if (cached) {
    const { merged, changed } = mergeRepoUpdates(cached, defaultCatalog);
    state = merged;
    if (changed) {
      safeSaveToStorage(state);
    }
    notify();
    return state;
  }

  state = {
    ...structuredClone(defaultCatalog),
    tombstones: { tools: [], workspaces: [], prompts: [] },
  };
  syncTopShortcuts(state.tools);
  notify();
  return state;
}

export function resetToDefaults() {
  if (!defaultCatalog) return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignora
  }
  state = {
    ...structuredClone(defaultCatalog),
    tombstones: { tools: [], workspaces: [], prompts: [] },
  };
  syncTopShortcuts(state.tools);
  notify();
}

export function exportCatalogJson() {
  syncTopShortcuts(state.tools);
  const cleanExport = {
    version: state.version || defaultCatalog?.version || "2.7.0",
    categories: state.categories,
    tools: state.tools,
    workspaces: state.workspaces,
    prompts: state.prompts,
  };
  return JSON.stringify(cleanExport, null, 2);
}

export function importCatalogJson(rawText) {
  const parsed = JSON.parse(rawText);
  const clean = sanitizeCatalog(parsed, { strict: true });
  state = {
    ...clean,
    tombstones: { tools: [], workspaces: [], prompts: [] },
  };
  persistState();
}

export function applyVisibleToolOrder(newVisibleIds) {
  if (!Array.isArray(newVisibleIds) || newVisibleIds.length < 2) return false;
  const visibleSet = new Set(newVisibleIds);
  const byId = new Map(state.tools.map((t) => [t.id, t]));
  const orderedSubset = newVisibleIds.map((id) => byId.get(id)).filter(Boolean);

  let subsetCursor = 0;
  state.tools = state.tools.map((tool) => {
    if (!visibleSet.has(tool.id)) return tool;
    const replacement = orderedSubset[subsetCursor];
    subsetCursor += 1;
    return replacement || tool;
  });

  persistState();
  return true;
}

export function upsertTool(rawTool) {
  const name = String(rawTool.name || "").trim();
  const url = String(rawTool.url || "").trim();
  if (!name) throw new Error("Nome da ferramenta é obrigatório.");
  if (!isSafeWebUrl(url)) {
    throw new Error("URL inválido: utiliza um endereço http:// ou https://.");
  }

  let protocolUrl;
  if (rawTool.protocolUrl && String(rawTool.protocolUrl).trim()) {
    const candidate = String(rawTool.protocolUrl).trim();
    if (!isSafeDesktopProtocol(candidate)) {
      throw new Error(`Protocolo local não permitido: "${candidate}".`);
    }
    protocolUrl = candidate;
  }

  let logo;
  if (rawTool.logo && String(rawTool.logo).trim()) {
    const candidateLogo = String(rawTool.logo).trim();
    if (!isSafeAssetPath(candidateLogo)) {
      throw new Error(`Caminho de logotipo inválido: "${candidateLogo}".`);
    }
    logo = candidateLogo;
  }

  const validCat = state.categories.some((c) => c.id === rawTool.category)
    ? rawTool.category
    : state.categories[0]?.id || "llm";

  const idx = rawTool.id ? state.tools.findIndex((t) => t.id === rawTool.id) : -1;
  const existing = idx >= 0 ? state.tools[idx] : null;

  const nextTool = {
    ...(existing || {}),
    id: existing?.id || rawTool.id || `${slugify(name)}-${Date.now().toString(36)}`,
    name,
    url,
    category: validCat,
    description: String(rawTool.description || "").trim(),
    color: sanitizeCssColor(rawTool.color, existing?.color || "#2563eb"),
    bannerBg: sanitizeCssColor(rawTool.bannerBg, existing?.bannerBg || "#f4f6fb"),
    pinned: rawTool.pinned !== undefined ? Boolean(rawTool.pinned) : Boolean(existing?.pinned),
    tags: Array.isArray(rawTool.tags) ? rawTool.tags.filter(Boolean).slice(0, 12) : [],
    isDesktopApp: Boolean(protocolUrl),
  };

  if (protocolUrl) nextTool.protocolUrl = protocolUrl;
  else delete nextTool.protocolUrl;

  if (logo) nextTool.logo = logo;
  else delete nextTool.logo;

  if (idx >= 0) {
    state.tools[idx] = nextTool;
  } else {
    state.tools.push(nextTool);
    state.tombstones.tools = state.tombstones.tools.filter((id) => id !== nextTool.id);
  }
  persistState();
}

export function togglePinTool(toolId) {
  const tool = state.tools.find((t) => t.id === toolId);
  if (!tool) return;
  tool.pinned = !tool.pinned;
  persistState();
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
  persistState();
}

export function upsertWorkspace(ws) {
  const toolSet = new Set(state.tools.map((t) => t.id));
  const cleanIds = Array.from(new Set((ws.toolIds || []).map(String).filter((id) => toolSet.has(id))));
  const idx = ws.id ? state.workspaces.findIndex((w) => w.id === ws.id) : -1;
  const nextWs = {
    id: idx >= 0 ? state.workspaces[idx].id : ws.id || `ws-${slugify(ws.name)}-${Date.now().toString(36)}`,
    name: String(ws.name || "").trim(),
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
  persistState();
}

export function deleteWorkspace(wsId) {
  state.workspaces = state.workspaces.filter((w) => w.id !== wsId);
  if (!state.tombstones.workspaces.includes(wsId)) {
    state.tombstones.workspaces.push(wsId);
  }
  persistState();
}

export function upsertPrompt(prompt) {
  const toolSet = new Set(state.tools.map((t) => t.id));
  const defaultToolId =
    prompt.defaultToolId && toolSet.has(prompt.defaultToolId) ? prompt.defaultToolId : "";
  const idx = prompt.id ? state.prompts.findIndex((p) => p.id === prompt.id) : -1;
  const nextPrompt = {
    id: idx >= 0 ? state.prompts[idx].id : prompt.id || `pr-${slugify(prompt.title)}-${Date.now().toString(36)}`,
    title: String(prompt.title || "").trim(),
    category: String(prompt.category || "Geral").trim() || "Geral",
    defaultToolId,
    content: String(prompt.content || "").trim(),
    pinned: Boolean(prompt.pinned),
  };

  if (idx >= 0) {
    state.prompts[idx] = nextPrompt;
  } else {
    state.prompts.push(nextPrompt);
    state.tombstones.prompts = state.tombstones.prompts.filter((id) => id !== nextPrompt.id);
  }
  persistState();
}

export function togglePinPrompt(promptId) {
  const p = state.prompts.find((item) => item.id === promptId);
  if (!p) return;
  p.pinned = !p.pinned;
  persistState();
}

export function duplicatePrompt(promptId) {
  const orig = state.prompts.find((item) => item.id === promptId);
  if (!orig) return null;
  const copy = {
    ...structuredClone(orig),
    id: `pr-${slugify(orig.title)}-${Date.now().toString(36)}`,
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
  persistState();
}
