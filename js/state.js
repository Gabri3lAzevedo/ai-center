const STORAGE_KEY = "ai_center_state_v1";
const TOP_SHORTCUT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

let defaultCatalog = null;
let state = {
  version: "2.4.0",
  categories: [],
  tools: [],
  workspaces: [],
  prompts: [],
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

/**
 * Sincroniza automaticamente os atalhos 1,2,3,4,5,6,7,8,9,0 com as 10 primeiras ferramentas.
 * Qualquer ferramenta fora do top 10 fica sem número de atalho.
 */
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

function persistState() {
  syncTopShortcuts(state.tools);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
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

function mergeRepoUpdates(saved, repo) {
  const merged = structuredClone(saved);
  let changed = false;
  const isUpgrade = compareSemver(repo.version, merged.version) > 0;

  const catIds = new Set((merged.categories || []).map((c) => c.id));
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

    if (isUpgrade && t.id === "antigravity" && repoMatch.isDesktopApp === false) {
      if (patched.isDesktopApp !== false || patched.protocolUrl) {
        patched.isDesktopApp = false;
        delete patched.protocolUrl;
        patched.description = repoMatch.description;
        changed = true;
      }
    }
    return patched;
  });

  for (const repoTool of repo.tools || []) {
    if (!existingToolIds.has(repoTool.id)) {
      merged.tools.push(structuredClone(repoTool));
      existingToolIds.add(repoTool.id);
      changed = true;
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

export async function initState() {
  const response = await fetch("data/catalog.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Falha ao carregar data/catalog.json (${response.status})`);
  }
  defaultCatalog = await response.json();
  syncTopShortcuts(defaultCatalog.tools);

  const savedState = localStorage.getItem(STORAGE_KEY);
  if (savedState) {
    try {
      const parsed = JSON.parse(savedState);
      if (Array.isArray(parsed.tools) && Array.isArray(parsed.categories)) {
        const base = {
          version: parsed.version || "1.0.0",
          categories: parsed.categories,
          tools: parsed.tools,
          workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
          prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
        };
        const { merged, changed } = mergeRepoUpdates(base, defaultCatalog);
        state = merged;
        if (changed) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        }
        notify();
        return state;
      }
    } catch {
      // fallback para catálogo base
    }
  }

  state = structuredClone(defaultCatalog);
  syncTopShortcuts(state.tools);
  notify();
  return state;
}

export function resetToDefaults() {
  if (!defaultCatalog) return;
  localStorage.removeItem(STORAGE_KEY);
  state = structuredClone(defaultCatalog);
  syncTopShortcuts(state.tools);
  notify();
}

export function exportCatalogJson() {
  syncTopShortcuts(state.tools);
  return JSON.stringify(state, null, 2);
}

export function importCatalogJson(rawText) {
  const parsed = JSON.parse(rawText);
  if (!Array.isArray(parsed.tools) || !Array.isArray(parsed.categories)) {
    throw new Error('JSON inválido: faltam os arrays obrigatórios "categories" e "tools".');
  }
  state = {
    version: parsed.version || "2.4.0",
    categories: parsed.categories,
    tools: parsed.tools,
    workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
    prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
  };
  persistState();
}

export function slugify(text) {
  return (
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || `item-${Date.now()}`
  );
}

/**
 * Aplica a nova ordem de um subconjunto (ou da lista completa) de IDs visíveis,
 * preservando a posição relativa das restantes ferramentas e recalculando os atalhos 1–0.
 */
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

/**
 * Materializa uma ordenação visual (ex.: A-Z) como nova ordem base antes de aplicar drag.
 */
export function commitToolOrder(orderedIds) {
  const map = new Map(state.tools.map((t) => [t.id, t]));
  const next = [];
  const seen = new Set();

  for (const id of orderedIds) {
    const item = map.get(id);
    if (item && !seen.has(id)) {
      next.push(item);
      seen.add(id);
    }
  }
  for (const item of state.tools) {
    if (!seen.has(item.id)) next.push(item);
  }
  state.tools = next;
  persistState();
}

export function upsertTool(tool) {
  const idx = state.tools.findIndex((t) => t.id === tool.id);
  if (idx >= 0) {
    state.tools[idx] = { ...state.tools[idx], ...tool };
  } else {
    state.tools.push({ ...tool, id: tool.id || `${slugify(tool.name)}-${Date.now().toString(36)}` });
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
  persistState();
}

export function upsertWorkspace(ws) {
  const idx = state.workspaces.findIndex((w) => w.id === ws.id);
  if (idx >= 0) {
    state.workspaces[idx] = { ...state.workspaces[idx], ...ws };
  } else {
    state.workspaces.push({ ...ws, id: ws.id || `ws-${slugify(ws.name)}-${Date.now().toString(36)}` });
  }
  persistState();
}

export function deleteWorkspace(wsId) {
  state.workspaces = state.workspaces.filter((w) => w.id !== wsId);
  persistState();
}

export function upsertPrompt(prompt) {
  const idx = state.prompts.findIndex((p) => p.id === prompt.id);
  if (idx >= 0) {
    state.prompts[idx] = { ...state.prompts[idx], ...prompt };
  } else {
    state.prompts.push({
      pinned: false,
      ...prompt,
      id: prompt.id || `pr-${slugify(prompt.title)}-${Date.now().toString(36)}`,
    });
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
  persistState();
}
