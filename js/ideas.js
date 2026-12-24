/**
 * AI Center v7.4 · Ideias de Futuros Projetos ("Meus Projetos")
 * Persistência local em localStorage, espelho automático na Ponte Local (/api/ideas),
 * reordenação manual (drag-and-drop + teclado Alt+Setas) e backup JSON.
 */

import { generateUniqueId, sanitizeCssColor, slugify } from "./utils.js";

const IDEAS_STORAGE_KEY = "ai_center_project_ideas_v1";
const IDEAS_META_KEY = "ai_center_project_ideas_meta_v1";
const MAX_IDEA_DESC_LENGTH = 8000;
const BRIDGE_FALLBACK_BASE = "http://127.0.0.1:8090";

export const IDEA_COLOR_PRESETS = [
  { id: "blue", label: "Azul", hex: "#2563eb" },
  { id: "cyan", label: "Ciano", hex: "#0ea5e9" },
  { id: "violet", label: "Violeta", hex: "#7c3aed" },
  { id: "emerald", label: "Esmeralda", hex: "#10b981" },
  { id: "amber", label: "Âmbar", hex: "#f59e0b" },
  { id: "rose", label: "Rosa", hex: "#f43f5e" },
];

let ideasList = [];
let localUpdatedAt = "";
let mirrorTimer = null;
const listeners = new Set();
const storageErrorListeners = new Set();

function isLocalBridgeOrigin() {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname.toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h.endsWith(".ts.net");
}

function getBridgeBase() {
  return isLocalBridgeOrigin() ? "" : BRIDGE_FALLBACK_BASE;
}

export function onIdeasStorageError(fn) {
  storageErrorListeners.add(fn);
  return () => storageErrorListeners.delete(fn);
}

export function subscribeIdeas(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  const snap = getIdeas();
  for (const fn of listeners) fn(snap);
}

function normalizeIdea(raw, existing = null) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim();
  const description = String(raw.description || "").trim().slice(0, MAX_IDEA_DESC_LENGTH);
  if (!title) return null;

  const now = new Date().toISOString();
  const id =
    existing?.id ||
    (typeof raw.id === "string" && raw.id.trim()) ||
    generateUniqueId(`idea-${slugify(title).slice(0, 18)}`);

  return {
    id,
    title,
    description,
    color: sanitizeCssColor(raw.color, existing?.color || "#2563eb"),
    pinned: raw.pinned !== undefined ? Boolean(raw.pinned) : Boolean(existing?.pinned),
    createdAt:
      typeof raw.createdAt === "string" && raw.createdAt
        ? raw.createdAt
        : existing?.createdAt || now,
    updatedAt:
      typeof raw.updatedAt === "string" && raw.updatedAt && !existing
        ? raw.updatedAt
        : now,
  };
}

function normalizeIdeasArray(rawArr) {
  if (!Array.isArray(rawArr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawArr) {
    const clean = normalizeIdea(item);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      out.push(clean);
    }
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

async function postIdeasToBridge(list, updatedAt) {
  if (typeof fetch !== "function") return false;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;
  try {
    const res = await fetch(`${getBridgeBase()}/api/ideas`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AI-Center-Action": "ideas-api",
      },
      body: JSON.stringify({
        updatedAt: updatedAt || new Date().toISOString(),
        ideas: list,
      }),
      signal: controller?.signal,
    });
    return Boolean(res.ok);
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function scheduleBridgeMirror(updatedAt) {
  if (mirrorTimer) clearTimeout(mirrorTimer);
  const snap = getIdeas();
  const ts = updatedAt || localUpdatedAt || new Date().toISOString();
  mirrorTimer = setTimeout(() => {
    mirrorTimer = null;
    postIdeasToBridge(snap, ts).catch(() => {});
  }, 420);
}

function saveIdeas({ updatedAt = null, mirror = true } = {}) {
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
  if (mirror) {
    scheduleBridgeMirror(ts);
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
  if (typeof fetch !== "function") return { status: "offline", count: ideasList.length };
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 2200) : null;
  try {
    const res = await fetch(`${getBridgeBase()}/api/ideas`, {
      method: "GET",
      cache: "no-cache",
      headers: { "X-AI-Center-Action": "ideas-api" },
      signal: controller?.signal,
    });
    if (!res.ok) return { status: "offline", count: ideasList.length };
    const data = await res.json();
    if (!data || !data.ok) return { status: "offline", count: ideasList.length };

    const remoteIdeas = normalizeIdeasArray(data.ideas);
    const remoteTs = typeof data.updatedAt === "string" ? data.updatedAt : "";

    if (ideasList.length === 0 && remoteIdeas.length > 0) {
      ideasList = remoteIdeas;
      saveIdeas({ updatedAt: remoteTs || new Date().toISOString(), mirror: false });
      notify();
      return { status: "restored", count: ideasList.length };
    }

    if (ideasList.length > 0 && (!data.exists || remoteIdeas.length === 0)) {
      const ts = localUpdatedAt || new Date().toISOString();
      await postIdeasToBridge(getIdeas(), ts);
      return { status: "mirrored", count: ideasList.length };
    }

    if (remoteIdeas.length > 0 && remoteTs && localUpdatedAt && remoteTs > localUpdatedAt) {
      ideasList = remoteIdeas;
      saveIdeas({ updatedAt: remoteTs, mirror: false });
      notify();
      return { status: "pulled", count: ideasList.length };
    }
    if (ideasList.length > 0 && localUpdatedAt && (!remoteTs || localUpdatedAt > remoteTs)) {
      await postIdeasToBridge(getIdeas(), localUpdatedAt);
      return { status: "pushed", count: ideasList.length };
    }

    return { status: "synced", count: ideasList.length };
  } catch {
    return { status: "offline", count: ideasList.length };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function getIdeas() {
  return ideasList.map((item) => ({ ...item }));
}

export function upsertIdea(raw) {
  const existing = raw?.id ? ideasList.find((i) => i.id === raw.id) || null : null;
  const clean = normalizeIdea(raw, existing);
  if (!clean) {
    throw new Error("O nome da ideia é obrigatório.");
  }
  if (!clean.description) {
    throw new Error("Escreve uma descrição para a ideia.");
  }

  const idx = ideasList.findIndex((i) => i.id === clean.id);
  if (idx >= 0) {
    ideasList[idx] = clean;
  } else {
    ideasList.unshift(clean);
  }
  saveIdeas();
  notify();
  return { ...clean };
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
  target.pinned = !target.pinned;
  target.updatedAt = new Date().toISOString();
  saveIdeas();
  notify();
  return { ...target };
}

export function applyVisibleIdeaOrder(newVisibleIds) {
  if (!Array.isArray(newVisibleIds) || newVisibleIds.length < 2) return false;
  const byId = new Map(ideasList.map((item) => [item.id, item]));
  const orderedSubset = Array.from(new Set(newVisibleIds.map(String))).filter((id) => byId.has(id));
  if (orderedSubset.length < 2) return false;
  const visibleSet = new Set(orderedSubset);
  const matchedCount = ideasList.reduce((acc, item) => acc + (visibleSet.has(item.id) ? 1 : 0), 0);
  if (orderedSubset.length !== matchedCount) return false;
  let cursor = 0;
  ideasList = ideasList.map((item) => {
    if (!visibleSet.has(item.id)) return item;
    const replacement = byId.get(orderedSubset[cursor]);
    cursor += 1;
    return replacement || item;
  });
  const ok = saveIdeas();
  notify();
  return ok;
}

export function moveIdeaInVisibleOrder(id, delta, visibleIds) {
  if (!Array.isArray(visibleIds) || visibleIds.length < 2) return false;
  const idx = visibleIds.indexOf(id);
  const nextIdx = idx + delta;
  if (idx < 0 || nextIdx < 0 || nextIdx >= visibleIds.length) return false;
  const next = [...visibleIds];
  const [moved] = next.splice(idx, 1);
  next.splice(nextIdx, 0, moved);
  return applyVisibleIdeaOrder(next);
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
      notify();
    } catch {
      // ignora
    }
  });
}
