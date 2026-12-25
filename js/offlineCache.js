/**
 * AI Center v7.14 — Cache Offline IndexedDB para "All The Chats" (com GC & Limite LRU)
 * Guarda snapshots da lista de chats, pastas, Top 5 e detalhes consultados.
 * Limpa automaticamente detalhes órfãos e limita o cache de detalhes a 25 entradas (LRU).
 */

const DB_NAME = "ai_center_offline_v1";
const DB_VERSION = 1;
const STORE_NAME = "kv";
const CHATS_SNAPSHOT_KEY = "chats_snapshot_v1";
const DETAIL_PREFIX = "chat_detail::";
const MAX_CACHED_DETAILS = 25;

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

async function idbGetAllKeys() {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbDeleteMany(keys) {
  if (!Array.isArray(keys) || !keys.length) return true;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const k of keys) store.delete(k);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function pruneOfflineChatDetails(validChatIds = null, maxEntries = MAX_CACHED_DETAILS) {
  const allKeys = await idbGetAllKeys();
  const detailKeys = allKeys.filter((k) => typeof k === "string" && k.startsWith(DETAIL_PREFIX));
  if (!detailKeys.length) return 0;

  const toDelete = [];
  const remaining = [];
  const validSet = validChatIds instanceof Set ? validChatIds : null;

  for (const k of detailKeys) {
    const cid = k.slice(DETAIL_PREFIX.length);
    if (validSet && !validSet.has(cid)) {
      toDelete.push(k);
    } else {
      remaining.push(k);
    }
  }

  if (remaining.length > maxEntries) {
    const entries = await Promise.all(
      remaining.map(async (k) => {
        const val = await idbGet(k);
        const ts = Date.parse(String(val?.cachedAt || "")) || 0;
        return { key: k, ts };
      })
    );
    entries.sort((a, b) => b.ts - a.ts);
    for (const stale of entries.slice(maxEntries)) {
      toDelete.push(stale.key);
    }
  }

  if (toDelete.length) {
    await idbDeleteMany(toDelete);
  }
  return toDelete.length;
}

export async function saveOfflineChatsSnapshot({ threads, folders, counts, lifetime, version }) {
  if (!Array.isArray(threads)) return false;
  const ok = await idbSet(CHATS_SNAPSHOT_KEY, {
    cachedAt: new Date().toISOString(),
    version: String(version || ""),
    threads,
    folders: Array.isArray(folders) ? folders : [],
    counts: counts || {},
    lifetime: lifetime || null,
  });
  if (ok && threads.length > 0) {
    const validIds = new Set(threads.map((t) => t?.id).filter(Boolean));
    pruneOfflineChatDetails(validIds).catch(() => {});
  }
  return ok;
}

export async function loadOfflineChatsSnapshot() {
  const snap = await idbGet(CHATS_SNAPSHOT_KEY);
  if (!snap || !Array.isArray(snap.threads)) return null;
  return snap;
}

export async function saveOfflineChatDetail(chatId, detailPayload) {
  if (!chatId || !detailPayload || !detailPayload.thread) return false;
  const ok = await idbSet(`${DETAIL_PREFIX}${chatId}`, {
    cachedAt: new Date().toISOString(),
    detail: detailPayload,
  });
  if (ok) {
    pruneOfflineChatDetails(null, MAX_CACHED_DETAILS).catch(() => {});
  }
  return ok;
}

export async function loadOfflineChatDetail(chatId) {
  if (!chatId) return null;
  const entry = await idbGet(`${DETAIL_PREFIX}${chatId}`);
  return entry?.detail || null;
}
