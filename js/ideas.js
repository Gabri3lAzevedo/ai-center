/**
 * AI Center v8.6 — Gestão de "Ideias de Projetos" & Timeline de Execução (js/ideas.js)
 * - Armazenadas em localStorage e sincronizadas exclusivamente via remoteSync.js
 *   (Supabase Cloud + Ponte Local /api/sync/state) sem novas tabelas.
 * - Campo timelineOrder: null = Banco de Ideias (backlog); 0, 1, 2... = posição na Timeline.
 */

import { generateUniqueId, sanitizeCssColor, slugify } from "./utils.js";

const IDEAS_STORAGE_KEY = "ai_center_project_ideas_v1";
const IDEAS_META_KEY = "ai_center_project_ideas_meta_v1";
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

function parseTimelineOrder(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function compactTimelineOrders(list) {
  const inTimeline = list
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.timelineOrder !== null)
    .sort((a, b) => a.item.timelineOrder - b.item.timelineOrder || a.idx - b.idx);

  const orderMap = new Map();
  inTimeline.forEach(({ item }, seqIdx) => {
    orderMap.set(item.id, seqIdx);
  });

  return list.map((item) => {
    const nextOrd = orderMap.has(item.id) ? orderMap.get(item.id) : null;
    if (item.timelineOrder === nextOrd) return item;
    return { ...item, timelineOrder: nextOrd };
  });
}

function normalizeIdea(raw, existing = null) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim();
  const description = String(raw.description || "").trim().slice(0, MAX_IDEA_DESC_LENGTH);
  if (!title) return null;

  const now = new Date().toISOString();
  const id =
    existing?.id ||
    (typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim()
      : generateUniqueId(`idea-${slugify(title).slice(0, 18) || "item"}`));

  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
    : typeof raw.tags === "string"
      ? raw.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 8)
      : existing?.tags || [];

  const hasExplicitTimelineOrder = Object.prototype.hasOwnProperty.call(raw, "timelineOrder");
  const timelineOrder = hasExplicitTimelineOrder
    ? parseTimelineOrder(raw.timelineOrder)
    : parseTimelineOrder(existing?.timelineOrder);

  return {
    id,
    title,
    description,
    color: sanitizeCssColor(raw.color || existing?.color, IDEA_COLOR_PRESETS[0].hex),
    pinned: Boolean(raw.pinned ?? existing?.pinned ?? false),
    tags,
    timelineOrder,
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
  return compactTimelineOrders(out);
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
  return { status: "delegated", count: ideasList.length };
}

export function getIdeas() {
  return ideasList.map((item) => ({ ...item }));
}

export function getTimelineIdeas() {
  return ideasList
    .filter((item) => item.timelineOrder !== null)
    .sort((a, b) => a.timelineOrder - b.timelineOrder)
    .map((item) => ({ ...item }));
}

export function getBacklogIdeas() {
  return ideasList
    .filter((item) => item.timelineOrder === null)
    .map((item) => ({ ...item }));
}

export function upsertIdea(raw) {
  const existing = raw.id ? ideasList.find((i) => i.id === raw.id) : null;
  const now = new Date().toISOString();
  const norm = normalizeIdea({ ...raw, updatedAt: now }, existing);
  if (!norm) return null;

  if (existing) {
    ideasList = compactTimelineOrders(ideasList.map((i) => (i.id === existing.id ? norm : i)));
  } else {
    ideasList = compactTimelineOrders([norm, ...ideasList]);
  }
  saveIdeas({ updatedAt: now });
  notify();
  return ideasList.find((i) => i.id === norm.id) || norm;
}

export function deleteIdea(id) {
  const before = ideasList.length;
  ideasList = compactTimelineOrders(ideasList.filter((i) => i.id !== id));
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

/**
 * Insere ou move uma ideia na Timeline de Execução na posição de encaixe (gap) indicada.
 * - insertIndex = null/undefined -> adiciona no fim da Timeline.
 * - insertIndex = 0..N -> insere antes do elemento nesse índice (ajustando automaticamente se já estava na Timeline).
 */
export function addIdeaToTimeline(id, insertIndex = null) {
  const target = ideasList.find((i) => i.id === id);
  if (!target) return false;

  const currentIds = ideasList
    .filter((i) => i.timelineOrder !== null)
    .sort((a, b) => a.timelineOrder - b.timelineOrder)
    .map((i) => i.id);

  const oldIdx = currentIds.indexOf(id);
  const rawPos =
    insertIndex === null || insertIndex === undefined || !Number.isFinite(Number(insertIndex))
      ? currentIds.length
      : Math.max(0, Math.min(currentIds.length, Math.floor(Number(insertIndex))));

  const nextIds = currentIds.filter((x) => x !== id);
  let targetPos = rawPos;
  if (oldIdx !== -1 && oldIdx < rawPos) {
    targetPos = Math.max(0, rawPos - 1);
  }
  targetPos = Math.max(0, Math.min(nextIds.length, targetPos));
  nextIds.splice(targetPos, 0, id);

  if (oldIdx !== -1 && nextIds.length === currentIds.length && nextIds.every((v, idx) => v === currentIds[idx])) {
    return false;
  }

  return applyTimelineOrder(nextIds, { touchedId: id });
}

export function moveIdeaInTimeline(id, insertIndex) {
  return addIdeaToTimeline(id, insertIndex);
}

export function stepIdeaInTimeline(id, delta) {
  if (!delta) return false;
  const currentIds = ideasList
    .filter((i) => i.timelineOrder !== null)
    .sort((a, b) => a.timelineOrder - b.timelineOrder)
    .map((i) => i.id);

  const idx = currentIds.indexOf(id);
  const targetIdx = idx + (delta > 0 ? 1 : -1);
  if (idx < 0 || targetIdx < 0 || targetIdx >= currentIds.length) return false;

  const nextIds = [...currentIds];
  const [moved] = nextIds.splice(idx, 1);
  nextIds.splice(targetIdx, 0, moved);
  return applyTimelineOrder(nextIds, { touchedId: id });
}

export function removeIdeaFromTimeline(id) {
  const target = ideasList.find((i) => i.id === id);
  if (!target || target.timelineOrder === null) return false;
  const now = new Date().toISOString();
  ideasList = compactTimelineOrders(
    ideasList.map((i) => (i.id === id ? { ...i, timelineOrder: null, updatedAt: now } : i))
  );
  saveIdeas({ updatedAt: now });
  notify();
  return true;
}

export function applyTimelineOrder(orderedIds, { touchedId = null } = {}) {
  if (!Array.isArray(orderedIds)) return false;
  const validIds = new Set(ideasList.map((i) => i.id));
  const cleanOrder = [];
  const seen = new Set();
  for (const id of orderedIds) {
    if (validIds.has(id) && !seen.has(id)) {
      seen.add(id);
      cleanOrder.push(id);
    }
  }
  const orderMap = new Map(cleanOrder.map((id, idx) => [id, idx]));
  const now = new Date().toISOString();
  let changed = false;

  const next = ideasList.map((item) => {
    const nextOrd = orderMap.has(item.id) ? orderMap.get(item.id) : null;
    if (item.timelineOrder === nextOrd) return item;
    changed = true;
    return {
      ...item,
      timelineOrder: nextOrd,
      updatedAt: item.id === touchedId ? now : item.updatedAt,
    };
  });

  if (!changed) return false;
  ideasList = next;
  saveIdeas({ updatedAt: now });
  notify();
  return true;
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
