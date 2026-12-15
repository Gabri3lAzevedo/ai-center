/**
 * AI Center v5.3 "All The Chats" — Cliente Reativo da Ponte Local (js/chats.js)
 * - Comunica exclusivamente com a ponte local privada (127.0.0.1:8090 ou mesmo host local).
 * - Zero dados guardados em catalog.json ou GitHub Pages.
 */

const BRIDGE_CANDIDATES = ["http://127.0.0.1:8090"];

function isLocalOrigin() {
  const h = window.location.hostname;
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

const listeners = new Set();

const chatsState = {
  initialized: false,
  loading: false,
  bridgeOnline: null,
  bridgeBase: null,
  version: "",
  fts5Ready: false,
  ollama: { reachable: false, models: [], chatModel: "", embedModel: "" },
  embeddingsCount: 0,
  indexingEmbeddings: false,
  ftsSemanticUsed: false,
  folders: [],
  threads: [],
  counts: {
    total: 0,
    active: 0,
    paused: 0,
    dormant: 0,
    renewed: 0,
    archived: 0,
    heavy: 0,
    pinnedInGemini: 0,
  },
  filters: {
    folder: "all",
    activity: "all",
    health: "all",
    status: "active",
    grouped: true,
    pinnedOnly: true,
    q: "",
  },
  ftsQuery: "",
  ftsResults: [],
  ftsLoading: false,
  lastError: "",
};

function notify() {
  for (const fn of listeners) {
    try {
      fn(chatsState);
    } catch {
      // ignora erro isolado
    }
  }
}

export function subscribeChats(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getChatsState() {
  return chatsState;
}

export function updateChatsFilters(patch, { silent = false } = {}) {
  chatsState.filters = { ...chatsState.filters, ...patch };
  if (!silent) notify();
}

let refreshSeq = 0;
let ftsSeq = 0;
let activeFtsAbort = null;

async function fetchBridgeJson(base, path, { method = "GET", body = null, timeoutMs = 4000, signal: extSignal = null } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExtAbort = () => controller.abort();
  if (extSignal) {
    if (extSignal.aborted) controller.abort();
    else extSignal.addEventListener("abort", onExtAbort, { once: true });
  }
  try {
    const headers = { "X-AI-Center-Action": "chats-api" };
    const opts = {
      method,
      headers,
      cache: "no-cache",
      signal: controller.signal,
    };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(`${base}${path}`, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
    if (extSignal) extSignal.removeEventListener("abort", onExtAbort);
  }
}

async function resolveBridgeBase() {
  if (chatsState.bridgeBase !== null && chatsState.bridgeOnline) {
    return chatsState.bridgeBase;
  }
  const candidates = isLocalOrigin() ? [""] : BRIDGE_CANDIDATES;
  for (const base of candidates) {
    try {
      const health = await fetchBridgeJson(base, "/api/chats/health?ollama=0", { timeoutMs: 1800 });
      if (health && health.ok) {
        chatsState.bridgeBase = base;
        chatsState.bridgeOnline = true;
        chatsState.version = health.version || "";
        chatsState.fts5Ready = Boolean(health.fts5Ready);
        if (health.stats) {
          const activePinned = Number(health.stats.pinnedThreads ?? health.stats.threads ?? 0);
          chatsState.counts.total = activePinned;
          chatsState.counts.pinnedInGemini = activePinned;
        }
        return base;
      }
    } catch {
      // tenta próximo candidato
    }
  }
  chatsState.bridgeOnline = false;
  chatsState.bridgeBase = null;
  return null;
}

export async function probeChatsHealth({ includeOllama = false } = {}) {
  const candidates = isLocalOrigin() ? [""] : BRIDGE_CANDIDATES;
  for (const base of candidates) {
    try {
      const qs = includeOllama ? "?ollama=1" : "?ollama=0";
      const health = await fetchBridgeJson(base, `/api/chats/health${qs}`, { timeoutMs: 2200 });
      if (health && health.ok) {
        chatsState.bridgeBase = base;
        chatsState.bridgeOnline = true;
        chatsState.initialized = true;
        chatsState.version = health.version || "";
        chatsState.fts5Ready = Boolean(health.fts5Ready);
        if (health.ollama) chatsState.ollama = health.ollama;
        if (health.stats) chatsState.embeddingsCount = Number(health.stats.embeddings || 0);
        if (health.stats) {
          const activePinned = Number(health.stats.pinnedThreads ?? health.stats.threads ?? 0);
          chatsState.counts = {
            ...chatsState.counts,
            total: activePinned,
            pinnedInGemini: activePinned,
          };
        }
        chatsState.lastError = "";
        notify();
        return health;
      }
    } catch {
      // offline
    }
  }
  chatsState.bridgeOnline = false;
  chatsState.initialized = true;
  notify();
  return null;
}

export async function refreshChats({ includeOllama = true } = {}) {
  const mySeq = ++refreshSeq;
  chatsState.loading = true;
  chatsState.lastError = "";
  notify();

  try {
    const base = await resolveBridgeBase();
    if (base === null) {
      chatsState.loading = false;
      chatsState.initialized = true;
      notify();
      return false;
    }

    const f = chatsState.filters;
    const params = new URLSearchParams();
    if (f.folder && f.folder !== "all") params.set("folder", f.folder);
    if (f.status && f.status !== "all") params.set("status", f.status);
    if (f.activity && f.activity !== "all") params.set("activity", f.activity);
    if (f.health && f.health !== "all") params.set("health", f.health);
    if (f.q && f.q.trim()) params.set("q", f.q.trim());
    params.set("grouped", f.grouped ? "1" : "0");
    params.set("pinned_only", f.pinnedOnly ? "1" : "0");

    const [listData, healthData] = await Promise.all([
      fetchBridgeJson(base, `/api/chats/list?${params.toString()}`, { timeoutMs: 4500 }),
      includeOllama
        ? fetchBridgeJson(base, "/api/chats/health?ollama=1", { timeoutMs: 2500 }).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (mySeq !== refreshSeq) return true;
    chatsState.bridgeOnline = true;
    chatsState.initialized = true;
    chatsState.threads = Array.isArray(listData.threads) ? listData.threads : [];
    chatsState.folders = Array.isArray(listData.folders) ? listData.folders : [];
    if (listData.counts) chatsState.counts = listData.counts;
    if (healthData && healthData.ok) {
      chatsState.version = healthData.version || chatsState.version;
      chatsState.fts5Ready = Boolean(healthData.fts5Ready);
      if (healthData.ollama) chatsState.ollama = healthData.ollama;
      if (healthData.stats) chatsState.embeddingsCount = Number(healthData.stats.embeddings || 0);
    }
    chatsState.lastError = "";
    return true;
  } catch (err) {
    if (mySeq !== refreshSeq) return false;
    chatsState.lastError = err.message || "Falha ao carregar chats locais.";
    chatsState.bridgeOnline = false;
    return false;
  } finally {
    if (mySeq === refreshSeq) {
      chatsState.loading = false;
      notify();
    }
  }
}

export async function searchChatsFts(query, limit = 12) {
  const myFtsSeq = ++ftsSeq;
  const clean = String(query || "").trim();
  if (activeFtsAbort) {
    activeFtsAbort.abort();
    activeFtsAbort = null;
  }
  if (clean.length < 2) {
    chatsState.ftsQuery = "";
    chatsState.ftsResults = [];
    chatsState.ftsSemanticUsed = false;
    chatsState.ftsLoading = false;
    notify();
    return [];
  }

  const base = await resolveBridgeBase();
  if (base === null || myFtsSeq !== ftsSeq) return [];

  const ac = new AbortController();
  activeFtsAbort = ac;
  chatsState.ftsQuery = clean;
  chatsState.ftsLoading = true;
  notify();

  try {
    const res = await fetchBridgeJson(
      base,
      `/api/chats/search?q=${encodeURIComponent(clean)}&limit=${encodeURIComponent(String(limit))}`,
      { timeoutMs: 3500, signal: ac.signal }
    );
    if (myFtsSeq !== ftsSeq) return [];
    const list = Array.isArray(res.results) ? res.results : [];
    chatsState.ftsResults = list;
    chatsState.ftsSemanticUsed = Boolean(res.semanticUsed);
    return list;
  } catch {
    return [];
  } finally {
    if (myFtsSeq === ftsSeq) {
      if (activeFtsAbort === ac) activeFtsAbort = null;
      chatsState.ftsLoading = false;
      notify();
    }
  }
}

export async function queryChatsForPalette(query, limit = 6) {
  const clean = String(query || "").trim();
  if (clean.length < 2) return [];
  const base = await resolveBridgeBase();
  if (base === null) return [];
  try {
    const res = await fetchBridgeJson(
      base,
      `/api/chats/search?q=${encodeURIComponent(clean)}&limit=${encodeURIComponent(String(limit))}`,
      { timeoutMs: 2200 }
    );
    return Array.isArray(res.results) ? res.results : [];
  } catch {
    return [];
  }
}

export async function getChatDetail(chatId, { limit = 80, offset = 0, order = "desc" } = {}) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(
    base,
    `/api/chats/detail?id=${encodeURIComponent(chatId)}&limit=${limit}&offset=${offset}&order=${encodeURIComponent(order)}`,
    { timeoutMs: 5000 }
  );
}

export async function updateChatThread(payload) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/update", {
    method: "POST",
    body: payload,
    timeoutMs: 5000,
  });
  await refreshChats({ includeOllama: false });
  return res;
}

export async function manageChatFolder(payload) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/folder", {
    method: "POST",
    body: payload,
    timeoutMs: 5000,
  });
  await refreshChats({ includeOllama: false });
  return res;
}

export async function triggerPrivateChatBackup() {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(base, "/api/chats/backup", {
    method: "POST",
    body: {},
    timeoutMs: 8000,
  });
}

export async function initChats() {
  await probeChatsHealth({ includeOllama: false });
}

export async function requestChatRenewHandoff(chatId) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(base, "/api/chats/handoff/request", {
    method: "POST",
    body: { kind: "renew_source", chat_id: chatId },
    timeoutMs: 5000,
  });
}

export async function requestBootFromCheckpoint({ chatId, checkpointId, bootPrompt, title }) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(base, "/api/chats/handoff/request", {
    method: "POST",
    body: {
      kind: "boot_new",
      source_chat_id: chatId || "",
      source_title: title || "",
      checkpoint_id: checkpointId ?? null,
      boot_prompt: bootPrompt || "",
    },
    timeoutMs: 5000,
  });
}

export async function linkChatLineage({ parentChatId, childChatId, checkpointId = null }) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/link-lineage", {
    method: "POST",
    body: {
      parent_chat_id: parentChatId,
      child_chat_id: childChatId,
      checkpoint_id: checkpointId,
    },
    timeoutMs: 5000,
  });
  await refreshChats({ includeOllama: false });
  return res;
}

export async function mergeChatsHandoff({ chatIds, targetTitle = "", customGoal = "", queueBoot = true }) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/merge", {
    method: "POST",
    body: {
      chat_ids: chatIds,
      target_title: targetTitle,
      custom_goal: customGoal,
      queue_boot: queueBoot,
    },
    timeoutMs: 8000,
  });
  await refreshChats({ includeOllama: false });
  return res;
}

export async function deleteChatCheckpoint(checkpointId) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/checkpoint/delete", {
    method: "POST",
    body: { checkpoint_id: checkpointId },
    timeoutMs: 5000,
  });
  await refreshChats({ includeOllama: false });
  return res;
}

export async function summarizeChatOllama({ chatId, alsoCheckpoint = false, queueBoot = false } = {}) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/ollama/summarize", {
    method: "POST",
    body: {
      chat_id: chatId,
      also_checkpoint: Boolean(alsoCheckpoint),
      queue_boot: Boolean(queueBoot),
    },
    timeoutMs: 245000,
  });
  await refreshChats({ includeOllama: true });
  return res;
}

export async function indexChatEmbeddingsOllama({ force = false } = {}) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  chatsState.indexingEmbeddings = true;
  notify();
  try {
    const res = await fetchBridgeJson(base, "/api/chats/ollama/index-embeddings", {
      method: "POST",
      body: { force: Boolean(force) },
      timeoutMs: 120000,
    });
    await refreshChats({ includeOllama: true });
    return res;
  } finally {
    chatsState.indexingEmbeddings = false;
    notify();
  }
}

export async function reorderChats(orderedIds) {
  if (!Array.isArray(orderedIds) || orderedIds.length < 2) return null;
  // Atualização otimista imediata em memória para zero flicker
  const byId = new Map(chatsState.threads.map((t) => [t.id, t]));
  const reordered = [];
  const used = new Set();
  for (const id of orderedIds) {
    const item = byId.get(id);
    if (item && !used.has(id)) {
      reordered.push(item);
      used.add(id);
    }
  }
  for (const t of chatsState.threads) {
    if (!used.has(t.id)) reordered.push(t);
  }
  chatsState.threads = reordered;

  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/reorder", {
    method: "POST",
    body: { ordered_ids: orderedIds },
    timeoutMs: 5000,
  });
  return res;
}
