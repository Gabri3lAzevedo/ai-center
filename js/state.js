const STORAGE_KEY = "ai_center_state_v1";
const PREFS_KEY = "ai_center_prefs_v1";

let defaultCatalog = null;
let state = {
  version: "1.0.0",
  categories: [],
  tools: [],
  workspaces: [],
  prompts: [],
};

let prefs = {
  launchMode: "popup",
};

const listeners = new Set();

function notify() {
  for (const fn of listeners) fn(state, prefs);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getState() {
  return state;
}

export function getPrefs() {
  return prefs;
}

export function setLaunchMode(mode) {
  prefs.launchMode = mode === "tab" ? "tab" : "popup";
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  notify();
}

function persistState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  notify();
}

export async function initState() {
  const savedPrefs = localStorage.getItem(PREFS_KEY);
  if (savedPrefs) {
    try {
      prefs = { ...prefs, ...JSON.parse(savedPrefs) };
    } catch {
      // ignora preferências corrompidas
    }
  }

  const response = await fetch("data/catalog.json", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Falha ao carregar data/catalog.json (${response.status})`);
  }
  defaultCatalog = await response.json();

  const savedState = localStorage.getItem(STORAGE_KEY);
  if (savedState) {
    try {
      const parsed = JSON.parse(savedState);
      if (Array.isArray(parsed.tools) && Array.isArray(parsed.categories)) {
        state = {
          version: parsed.version || defaultCatalog.version,
          categories: parsed.categories,
          tools: parsed.tools,
          workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
          prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
        };
        notify();
        return state;
      }
    } catch {
      // fallback para catálogo base
    }
  }

  state = structuredClone(defaultCatalog);
  notify();
  return state;
}

export function resetToDefaults() {
  if (!defaultCatalog) return;
  localStorage.removeItem(STORAGE_KEY);
  state = structuredClone(defaultCatalog);
  notify();
}

export function exportCatalogJson() {
  return JSON.stringify(state, null, 2);
}

export function importCatalogJson(rawText) {
  const parsed = JSON.parse(rawText);
  if (!Array.isArray(parsed.tools) || !Array.isArray(parsed.categories)) {
    throw new Error("JSON inválido: faltam os arrays obrigatórios \"categories\" e \"tools\".");
  }
  state = {
    version: parsed.version || "1.0.0",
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
    state.prompts.push({ ...prompt, id: prompt.id || `pr-${slugify(prompt.title)}-${Date.now().toString(36)}` });
  }
  persistState();
}

export function deletePrompt(promptId) {
  state.prompts = state.prompts.filter((p) => p.id !== promptId);
  persistState();
}
