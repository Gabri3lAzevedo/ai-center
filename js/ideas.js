/**
 * AI Center v4.13 · Ideias de Futuros Projetos ("Meus Projetos")
 * Persistência local em localStorage, sincronização entre separadores e backup JSON.
 */

import { generateUniqueId, sanitizeCssColor, slugify } from "./utils.js";

const IDEAS_STORAGE_KEY = "ai_center_project_ideas_v1";
const MAX_IDEA_DESC_LENGTH = 8000;

export const IDEA_COLOR_PRESETS = [
  { id: "blue", label: "Azul", hex: "#2563eb" },
  { id: "cyan", label: "Ciano", hex: "#0ea5e9" },
  { id: "violet", label: "Violeta", hex: "#7c3aed" },
  { id: "emerald", label: "Esmeralda", hex: "#10b981" },
  { id: "amber", label: "Âmbar", hex: "#f59e0b" },
  { id: "rose", label: "Rosa", hex: "#f43f5e" },
];

let ideasList = [];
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
    updatedAt: now,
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

function saveIdeas() {
  try {
    localStorage.setItem(IDEAS_STORAGE_KEY, JSON.stringify(ideasList));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar ideias em localStorage:", err);
    for (const fn of storageErrorListeners) fn(err);
    return false;
  }
}

export function loadIdeas() {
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
      notify();
    } catch {
      // ignora
    }
  });
}
