/**
 * Gestão de "Ideias de Projetos" — armazenadas em localStorage e sincronizadas
 * exclusivamente via remoteSync.js (Supabase Cloud + Ponte Local /api/sync/state).
 * v8.4: remove canal concorrente duplicado /api/ideas e envia { source: "storage" } em eventos cross-tab.
 */

import { generateUniqueId, sanitizeCssColor, slugify } from "./utils.js";

const IDEAS_STORAGE_KEY = "ai_center_project_ideas_v1";
const IDEAS_META_KEY = "ai_center_project_ideas_meta_v1";
const MAX_IDEA_DESC_LENGTH = 500;

export const IDEA_COLOR_PRESETS = [
  "#38bdf8",
  "#2563eb",
  "#8b5cf6",
  "#ec4899",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#06b6d4",
];

let ideasList = [];
let localUpdatedAt = "";
const listeners = new Set();
const storageErrorListeners = new Set();

export function onIdeasStorageError(fn) {
  storageErrorListeners.add(fn);
  return () => storageErrorListeners.delete(fn);
}

export function subscribeIdeas(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(meta = null) {
  const snap = getIdeas();
  for (const fn of listeners) fn(snap, meta);
}

function normalizeIdea(raw, existing = null) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim();
  const description = String(raw.description || "").trim().slice(0, MAX_IDEA_DESC_LENGTH);
  if (!title) return null;

  const now = new Date().toISOString();
  const existingIds = new Set(ideasList.filter((i) => !existing || i.id !== existing.id).map((i) => i.id));
  const id =
    existing?.id ||
    (typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim()
      : generateUniqueId(slugify(title) || "idea", existingIds, "idea"));

  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
    : typeof raw.tags === "string"
      ? raw.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 8)
      : existing?.tags || [];

  return {
    id,
    title,
    description,
    color: sanitizeCssColor(raw.color || existing?.color, IDEA_COLOR_PRESETS[0]),
    pinned: Boolean(raw.pinned ?? existing?.pinned ?? false),
    tags,
    createdAt: existing?.createdAt || (typeof raw.createdAt === "string" ? raw.createdAt : now),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
  };
}

function normalizeIdeasArray(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const norm = normalizeIdea(item);
    if (!norm || seen.has(norm.id)) continue;
    seen.add(norm.id);
    out.push(norm);
  }
  return out;
}

function readLocalMetaUpdatedAt() {
  try {
    const raw = localStorage.getItem(IDEAS_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.updatedAt === "string") return parsed.updatedAt;
    }
  } catch {
    // ignora
  }
  return "";
}

function saveIdeas({ updatedAt = null } = {}) {
  const ts = updatedAt || new Date().toISOString();
  localUpdatedAt = ts;
  let ok = false;
  try {
    localStorage.setItem(IDEAS_STORAGE_KEY, JSON.stringify(ideasList));
    localStorage.setItem(IDEAS_META_KEY, JSON.stringify({ updatedAt: ts }));
    ok = true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar ideias em localStorage:", err);
    for (const fn of storageErrorListeners) fn(err);
  }
  return ok;
}

export function loadIdeas() {
  localUpdatedAt = readLocalMetaUpdatedAt();
  try {
    const raw = localStorage.getItem(IDEAS_STORAGE_KEY);
    if (raw) {
      ideasList = normalizeIdeasArray(JSON.parse(raw));
      return getIdeas();
    }
  } catch {
    // ignora
  }
  ideasList = [];
  return getIdeas();
}

export async function syncIdeasFromBridge() {
  // Delegado ao motor unificado remoteSync.js (sem corrida paralela nem pedidos a 127.0.0.1 em mobile remoto)
  return { status: "delegated", count: ideasList.length };
}

export function getIdeas() {
  return ideasList.map((item) => ({ ...item }));
}

export function upsertIdea(raw) {
  const existing = raw.id ? ideasList.find((i) => i.id === raw.id) : null;
  const now = new Date().toISOString();
  const norm = normalizeIdea({ ...raw, updatedAt: now }, existing);
  if (!norm) return null;

  if (existing) {
    ideasList = ideasList.map((i) => (i.id === existing.id ? norm : i));
  } else {
    ideasList = [norm, ...ideasList];
  }
  saveIdeas({ updatedAt: now });
  notify();
  return norm;
}

export function deleteIdea(id) {
  const before = ideasList.length;
  ideasList = ideasList.filter((i) => i.id !== id);
  if (ideasList.length === before) return false;
  saveIdeas();
  notify();
  return true;
}

export function togglePinIdea(id) {
  const target = ideasList.find((i) => i.id === id);
  if (!target) return null;
  const updated = { ...target, pinned: !target.pinned, updatedAt: new Date().toISOString() };
  ideasList = ideasList.map((i) => (i.id === id ? updated : i));
  saveIdeas({ updatedAt: updated.updatedAt });
  notify();
  return updated;
}

export function applyVisibleIdeaOrder(newVisibleIds) {
  if (!Array.isArray(newVisibleIds) || newVisibleIds.length < 2) return false;
  const visSet = new Set(newVisibleIds);
  const byId = new Map(ideasList.map((i) => [i.id, i]));
  const orderedSubset = newVisibleIds.map((id) => byId.get(id)).filter(Boolean);
  if (orderedSubset.length < 2) return false;

  let ptr = 0;
  const next = ideasList.map((item) => {
    if (!visSet.has(item.id)) return item;
    const replacement = orderedSubset[ptr];
    ptr += 1;
    return replacement || item;
  });
  ideasList = next;
  saveIdeas();
  notify();
  return true;
}

export function moveIdeaInVisibleOrder(id, delta, visibleIds) {
  if (!Array.isArray(visibleIds) || visibleIds.length < 2) return false;
  const idx = visibleIds.indexOf(id);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= visibleIds.length) return false;
  const nextOrder = [...visibleIds];
  const [moved] = nextOrder.splice(idx, 1);
  nextOrder.splice(targetIdx, 0, moved);
  return applyVisibleIdeaOrder(nextOrder);
}

export function exportIdeasSnapshot() {
  return getIdeas();
}

export function importIdeasSnapshot(rawList) {
  ideasList = normalizeIdeasArray(rawList);
  saveIdeas();
  notify();
  return getIdeas();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== IDEAS_STORAGE_KEY) return;
    try {
      ideasList = event.newValue ? normalizeIdeasArray(JSON.parse(event.newValue)) : [];
      localUpdatedAt = readLocalMetaUpdatedAt();
      notify({ source: "storage" });
    } catch {
      // ignora
    }
  });
}
