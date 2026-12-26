/**
 * AI Center v8.4 — Cache Offline IndexedDB para "All The Chats" (Resiliente + Cursor 1-TX GC & LRU)
 * Melhorias v8.4:
 *  - Nunca memoriza null permanentemente se indexedDB.open falhar (permite retry posterior).
 *  - Listeners onversionchange / onclose fecham e reiniciam dbPromise de forma segura.
 *  - pruneOfflineChatDetails() usa uma única transação readonly + openCursor() (elimina N+1 transações).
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
  const p = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignora
          }
          if (dbPromise === p) dbPromise = null;
        };
        db.onclose = () => {
          if (dbPromise === p) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (dbPromise === p) dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        if (dbPromise === p) dbPromise = null;
        resolve(null);
      };
    } catch {
      if (dbPromise === p) dbPromise = null;
      resolve(null);
    }
  });
  dbPromise = p;
  return p;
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

async function idbReadAllDetailMeta() {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const out = [];
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(out);
          return;
        }
        const k = cursor.key;
        if (typeof k === "string" && k.startsWith(DETAIL_PREFIX)) {
          const ts = Date.parse(String(cursor.value?.cachedAt || "")) || 0;
          out.push({ key: k, chatId: k.slice(DETAIL_PREFIX.length), ts });
        }
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    } catch {
      resolve(out);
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
  const entries = await idbReadAllDetailMeta();
  if (!entries.length) return 0;

  const toDelete = [];
  const remaining = [];
  const validSet = validChatIds instanceof Set ? validChatIds : null;

  for (const item of entries) {
    if (validSet && !validSet.has(item.chatId)) {
      toDelete.push(item.key);
    } else {
      remaining.push(item);
    }
  }

  if (remaining.length > maxEntries) {
    remaining.sort((a, b) => b.ts - a.ts);
    for (const stale of remaining.slice(maxEntries)) {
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
