/**
 * AI Center v7.6 — Cache Offline IndexedDB para "All The Chats"
 * Guarda automaticamente snapshots da lista de chats, pastas, Top 5 e detalhes consultados
 * para permitir leitura completa no telemóvel mesmo quando o PC está desligado.
 */

const DB_NAME = "ai_center_offline_v1";
const DB_VERSION = 1;
const STORE_NAME = "kv";
const CHATS_SNAPSHOT_KEY = "chats_snapshot_v1";
const DETAIL_PREFIX = "chat_detail::";

let dbPromise = null;

function openDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key, value) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function saveOfflineChatsSnapshot({ threads, folders, counts, lifetime, version }) {
  if (!Array.isArray(threads)) return false;
  return idbSet(CHATS_SNAPSHOT_KEY, {
    cachedAt: new Date().toISOString(),
    version: String(version || ""),
    threads,
    folders: Array.isArray(folders) ? folders : [],
    counts: counts || {},
    lifetime: lifetime || null,
  });
}

export async function loadOfflineChatsSnapshot() {
  const snap = await idbGet(CHATS_SNAPSHOT_KEY);
  if (!snap || !Array.isArray(snap.threads)) return null;
  return snap;
}

export async function saveOfflineChatDetail(chatId, detailPayload) {
  if (!chatId || !detailPayload || !detailPayload.thread) return false;
  return idbSet(`${DETAIL_PREFIX}${chatId}`, {
    cachedAt: new Date().toISOString(),
    detail: detailPayload,
  });
}

export async function loadOfflineChatDetail(chatId) {
  if (!chatId) return null;
  const entry = await idbGet(`${DETAIL_PREFIX}${chatId}`);
  return entry?.detail || null;
}
