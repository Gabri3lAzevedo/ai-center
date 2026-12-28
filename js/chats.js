/**
 * AI Center v8.7 "All The Chats" — Cliente Reativo da Ponte Local (js/chats.js)
 * - Comunica exclusivamente com a ponte local privada (127.0.0.1:8090 ou mesmo host local).
 * - Zero dados guardados em catalog.json ou GitHub Pages.
 */

import {
  saveOfflineChatsSnapshot,
  loadOfflineChatsSnapshot,
  saveOfflineChatDetail,
  loadOfflineChatDetail,
} from "./offlineCache.js";
import { foldText } from "./utils.js";
import {
  isLocalBridgeHost as isLocalOrigin,
  isMobileRemoteClient,
  fnv1aHash,
} from "./env.js";
import {
  isCloudSignedIn,
  pushCloudChatsSnapshot,
  fetchCloudChatsSnapshot,
} from "./cloudSync.js";

const BRIDGE_CANDIDATES = ["http://127.0.0.1:8090"];
const CHATS_UI_PREFS_KEY = "ai_center_chats_ui_v54";
const VALID_CHAT_SORTS = new Set(["manual", "tokens_desc", "turns_desc", "recent", "az"]);
const DEFAULT_CHAT_SORT = "recent";

function loadChatsUiPrefs() {
  try {
    const raw = localStorage.getItem(CHATS_UI_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        viewMode: ["grid", "compact", "list"].includes(p?.viewMode) ? p.viewMode : "grid",
        groupByFolder: Boolean(p?.groupByFolder),
        sort: VALID_CHAT_SORTS.has(p?.sort) ? p.sort : DEFAULT_CHAT_SORT,
      };
    }
  } catch {
    // ignora
  }
  return { viewMode: "grid", groupByFolder: true, sort: DEFAULT_CHAT_SORT };
}

function saveChatsUiPrefs(prefs) {
  try {
    localStorage.setItem(CHATS_UI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignora
  }
}

const listeners = new Set();
const initialChatsUiPrefs = loadChatsUiPrefs();

const chatsState = {
  initialized: false,
  loading: false,
  bridgeOnline: null,
  bridgeBase: null,
  offlineSnapshot: false,
  cloudMode: false,
  snapshotCachedAt: "",
  version: "",
  fts5Ready: false,
  ollama: { reachable: false, models: [], chatModel: "", embedModel: "" },
  settings: { autoDailyBackup: true, autoSummarize: false, autoSummarizeMinDelta: 6, lastAutoBackupDate: "" },
  lifetime: { platform: "gemini", turns: 0, chars: 0, tokens: 0, chats: 0, deletedChats: 0, topChats: [] },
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
    critical: 0,
    heavy: 0,
    missingSummary: 0,
    partialHistory: 0,
    withCheckpoints: 0,
    starred: 0,
    pinnedInGemini: 0,
  },
  filters: {
    folder: "all",
    activity: "all",
    health: "all",
    memory: "all",
    tag: "",
    status: "active",
    grouped: true,
    pinnedOnly: true,
    sort: initialChatsUiPrefs.sort,
    q: "",
  },
  ui: initialChatsUiPrefs,
  selectedIds: new Set(),
  summarizingIds: new Set(),
  batchSummarize: {
    running: false,
    cancelled: false,
    total: 0,
    done: 0,
    failed: 0,
    currentTitle: "",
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
  const next = { ...chatsState.filters, ...patch };
  if (patch && Object.prototype.hasOwnProperty.call(patch, "sort")) {
    const validSort = VALID_CHAT_SORTS.has(patch.sort) ? patch.sort : DEFAULT_CHAT_SORT;
    next.sort = validSort;
    chatsState.ui = { ...chatsState.ui, sort: validSort };
    saveChatsUiPrefs(chatsState.ui);
  }
  chatsState.filters = next;
  if (!silent) notify();
}

export function resetChatsFilters({ keepFolder = false } = {}) {
  chatsState.filters = {
    folder: keepFolder ? chatsState.filters.folder : "all",
    activity: "all",
    health: "all",
    memory: "all",
    tag: "",
    status: "active",
    grouped: true,
    pinnedOnly: true,
    sort: chatsState.filters.sort || DEFAULT_CHAT_SORT,
    q: "",
  };
  chatsState.ftsQuery = "";
  chatsState.ftsResults = [];
  chatsState.ftsSemanticUsed = false;
  chatsState.ftsLoading = false;
  notify();
}

export function updateChatsUiPrefs(patch) {
  chatsState.ui = { ...chatsState.ui, ...patch };
  saveChatsUiPrefs(chatsState.ui);
  notify();
}

export function toggleChatSelection(chatId) {
  if (!chatId) return;
  if (chatsState.selectedIds.has(chatId)) {
    chatsState.selectedIds.delete(chatId);
  } else {
    chatsState.selectedIds.add(chatId);
  }
  notify();
}

export function clearChatSelection({ silent = false } = {}) {
  if (chatsState.selectedIds.size === 0) return;
  chatsState.selectedIds.clear();
  if (!silent) notify();
}

export function selectAllVisibleChats() {
  for (const t of chatsState.threads) {
    if (t?.id) chatsState.selectedIds.add(t.id);
  }
  notify();
}

let refreshSeq = 0;
let ftsSeq = 0;
let activeFtsAbort = null;
let lastDataSignature = "";
let lastFetchCompletedAt = 0;
let silentConsecutiveFailures = 0;
let pendingSilentRender = false;
let autoRefreshTimerId = null;
let autoRefreshVisHandler = null;
let autoRefreshShouldPause = null;
let autoRefreshInFlight = false;

function computeChatsDataSignature({ threads, folders, counts, ollama, embeddingsCount, lifetime }) {
  const thPart = (threads || [])
    .map((t) =>
      [
        t.id,
        t.title,
        t.folder_id,
        t.status,
        t.pinned_in_hub ? 1 : 0,
        t.pinned_in_gemini ? 1 : 0,
        t.sort_order || 0,
        t.turns_count || 0,
        t.est_tokens || 0,
        t.is_complete_history ? 1 : 0,
        t.checkpoints_count || 0,
        t.lineage_size || 1,
        t.generation || 1,
        t.last_activity_at || "",
        t.last_synced_at || "",
        t.last_summarized_at || "",
        fnv1aHash(`${t.summary || ""}\0${t.current_state || ""}\0${t.notes || ""}`),
        Array.isArray(t.tags) ? t.tags.join(",") : "",
      ].join("|")
    )
    .join(";");
  const fldPart = (folders || []).map((f) => `${f.id}:${f.name}:${f.color}:${f.count}`).join(",");
  const cntPart = counts ? JSON.stringify(counts) : "";
  const olPart = `${ollama?.reachable ? 1 : 0}:${ollama?.chatModel || ""}:${embeddingsCount || 0}`;
  const ltTopPart = Array.isArray(lifetime?.topChats) ? lifetime.topChats.map((c) => `${c.chat_id}:${c.tokens}:${c.deleted ? 1 : 0}`).join(",") : "";
  const ltPart = `${lifetime?.turns || 0}:${lifetime?.tokens || 0}:${lifetime?.chats || 0}:${ltTopPart}`;
  return `${thPart}##${fldPart}##${cntPart}##${olPart}##${ltPart}`;
}

export function consumeSilentRenderFlag() {
  const val = pendingSilentRender;
  pendingSilentRender = false;
  return val;
}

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

let lastOllamaHealthAt = 0;

async function resolveBridgeBase({ includeOllama = false } = {}) {
  if (chatsState.bridgeBase !== null && chatsState.bridgeOnline) {
    return chatsState.bridgeBase;
  }
  if (isMobileRemoteClient()) {
    chatsState.bridgeOnline = false;
    chatsState.bridgeBase = null;
    return null;
  }
  const candidates = isLocalOrigin() ? [""] : BRIDGE_CANDIDATES;
  const qs = includeOllama ? "?ollama=1" : "?ollama=0";
  for (const base of candidates) {
    try {
      const health = await fetchBridgeJson(base, `/api/chats/health${qs}`, { timeoutMs: includeOllama ? 2500 : 1800 });
      if (health && health.ok) {
        chatsState.bridgeBase = base;
        chatsState.bridgeOnline = true;
        chatsState.version = health.version || "";
        chatsState.fts5Ready = Boolean(health.fts5Ready);
        if (health.ollama) {
          chatsState.ollama = health.ollama;
          lastOllamaHealthAt = Date.now();
        }
        if (health.settings) chatsState.settings = { ...chatsState.settings, ...health.settings };
        if (health.lifetime) chatsState.lifetime = { ...chatsState.lifetime, ...health.lifetime };
        if (health.stats) {
          chatsState.embeddingsCount = Number(health.stats.embeddings || 0);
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

function patchThreadInState(updatedThread) {
  if (!updatedThread || !updatedThread.id) return;
  const idx = chatsState.threads.findIndex((t) => t.id === updatedThread.id);
  if (idx < 0) return;
  const prev = chatsState.threads[idx];
  const hadSummary = Boolean((prev.summary || "").trim());
  const hasSummaryNow = Boolean((updatedThread.summary || "").trim());
  chatsState.threads[idx] = { ...prev, ...updatedThread };
  if (!hadSummary && hasSummaryNow && Number(chatsState.counts.missingSummary || 0) > 0) {
    chatsState.counts = {
      ...chatsState.counts,
      missingSummary: Math.max(0, Number(chatsState.counts.missingSummary) - 1),
    };
  }
  lastDataSignature = computeChatsDataSignature({
    threads: chatsState.threads,
    folders: chatsState.folders,
    counts: chatsState.counts,
    ollama: chatsState.ollama,
    embeddingsCount: chatsState.embeddingsCount,
    lifetime: chatsState.lifetime,
  });
}

function applyOfflineFiltersToSnapshot(snap) {
  const f = chatsState.filters;
  const q = foldText((f.q || "").trim());
  const tagQ = foldText((f.tag || "").trim().replace(/^#/, ""));
  let list = Array.isArray(snap.threads) ? [...snap.threads] : [];
  if (f.folder && f.folder !== "all") list = list.filter((t) => t.folder_id === f.folder);
  if (f.status && f.status !== "all") list = list.filter((t) => t.status === f.status);
  if (f.health && f.health !== "all") {
    list = f.health === "heavy"
      ? list.filter((t) => t.context_health === "amber" || t.context_health === "red")
      : list.filter((t) => t.context_health === f.health);
  }
  if (f.activity && f.activity !== "all") {
    const daysOf = (t) => {
      if (t.days_since_activity !== undefined && t.days_since_activity !== null) return Number(t.days_since_activity);
      const ms = Date.parse(String(t.last_activity_at || ""));
      return Number.isFinite(ms) ? Math.max(0, Math.floor((Date.now() - ms) / 86400000)) : 999;
    };
    if (f.activity === "today") list = list.filter((t) => daysOf(t) <= 1);
    else if (f.activity === "week" || f.activity === "active") list = list.filter((t) => daysOf(t) < 7);
    else if (f.activity === "paused") list = list.filter((t) => { const d = daysOf(t); return d >= 7 && d <= 30; });
    else if (f.activity === "dormant") list = list.filter((t) => daysOf(t) > 30);
  }
  if (f.memory && f.memory !== "all") {
    if (f.memory === "has_summary") list = list.filter((t) => Boolean((t.summary || "").trim()));
    else if (f.memory === "no_summary" || f.memory === "missing_summary") list = list.filter((t) => !(t.summary || "").trim());
    else if (f.memory === "partial") list = list.filter((t) => Number(t.turns_count || 0) > 0 && !t.is_complete_history);
    else if (f.memory === "has_checkpoints" || f.memory === "checkpoints") list = list.filter((t) => Number(t.checkpoints_count || 0) > 0);
    else if (f.memory === "has_lineage") list = list.filter((t) => Number(t.lineage_size || 1) > 1 || Number(t.generation || 1) > 1);
    else if (f.memory === "starred") list = list.filter((t) => Boolean(t.pinned_in_hub));
  }
  if (tagQ) {
    list = list.filter((t) => (t.tags || []).some((tg) => foldText(tg) === tagQ));
  }
  if (q) {
    list = list.filter((t) =>
      foldText(t.title).includes(q) ||
      foldText(t.summary).includes(q) ||
      foldText(t.current_state).includes(q) ||
      foldText(t.notes).includes(q) ||
      (t.tags || []).some((tg) => foldText(tg).includes(q))
    );
  }
  const sort = f.sort || "recent";
  list.sort((a, b) => {
    const pinDiff = (b.pinned_in_hub ? 1 : 0) - (a.pinned_in_hub ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    if (sort === "tokens_desc") return (b.est_tokens || 0) - (a.est_tokens || 0);
    if (sort === "turns_desc") return (b.turns_count || 0) - (a.turns_count || 0);
    if (sort === "az") return String(a.title || "").localeCompare(String(b.title || ""), "pt");
    if (sort === "manual") return Number(a.sort_order || 0) - Number(b.sort_order || 0);
    return String(b.last_activity_at || "").localeCompare(String(a.last_activity_at || ""));
  });
  return list;
}

let lastCloudChatsPayloadHash = "";
let lastCloudChatsPushAt = 0;
let cloudChatsPushInFlight = null;

function computeChatsSnapshotHash(threads, folders, counts) {
  const core = (Array.isArray(threads) ? threads : []).map((t) => [
    t.id,
    t.title,
    t.folder_id,
    t.status,
    t.pinned_in_hub ? 1 : 0,
    t.sort_order || 0,
    t.turns_count || 0,
    t.est_tokens || 0,
    t.last_activity_at || "",
    t.last_synced_at || "",
    fnv1aHash(`${t.summary || ""}\0${t.current_state || ""}\0${t.notes || ""}`),
    (t.tags || []).join(","),
  ]);
  return fnv1aHash(JSON.stringify({ core, fc: (folders || []).length, ct: counts?.total || 0 }));
}

async function pushSnapshotDeduped({ threads, folders, counts, lifetime, force = false }) {
  if (!isCloudSignedIn() || !Array.isArray(threads) || !threads.length) return false;
  const payloadHash = computeChatsSnapshotHash(threads, folders, counts);
  if (!force && payloadHash === lastCloudChatsPayloadHash) {
    return true;
  }
  if (cloudChatsPushInFlight) return cloudChatsPushInFlight;
  cloudChatsPushInFlight = pushCloudChatsSnapshot({ threads, folders, counts, lifetime })
    .then((ok) => {
      if (ok) {
        lastCloudChatsPayloadHash = payloadHash;
        lastCloudChatsPushAt = Date.now();
      }
      return ok;
    })
    .catch(() => false)
    .finally(() => {
      cloudChatsPushInFlight = null;
    });
  return cloudChatsPushInFlight;
}

/* AI_CENTER_V88_SYNC_ENGINE */
let cloudChatsMirrorTimer = null;
let pendingCloudChatsResync = false;
let cloudChatsFlushBound = false;

function normalizeActiveChatCounts(threads, rawCounts) {
  const base = rawCounts && typeof rawCounts === "object" ? { ...rawCounts } : {};
  if (!Array.isArray(threads)) return base;
  const activeCount = threads.filter((t) => (t?.status || "active") === "active").length;
  return {
    ...base,
    active: activeCount,
    total: activeCount,
    pinnedInGemini: activeCount,
  };
}

function bindCloudChatsPagehideFlush() {
  if (cloudChatsFlushBound || typeof window === "undefined") return;
  cloudChatsFlushBound = true;
  const flushNow = () => {
    if (!cloudChatsMirrorTimer && !pendingCloudChatsResync) return;
    if (cloudChatsMirrorTimer) {
      clearTimeout(cloudChatsMirrorTimer);
      cloudChatsMirrorTimer = null;
    }
    pendingCloudChatsResync = false;
    syncChatsToCloudNow({ force: false }).catch(() => {});
  };
  window.addEventListener("pagehide", flushNow);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushNow();
  });
}

function scheduleCloudChatsMirror({ delayMs = 900, minGapMs = 3500, force = false } = {}) {
  if (!isCloudSignedIn() || isMobileRemoteClient()) return;
  bindCloudChatsPagehideFlush();
  if (cloudChatsPushInFlight) {
    pendingCloudChatsResync = true;
    return;
  }
  const elapsed = Date.now() - lastCloudChatsPushAt;
  const waitMs = force ? Math.max(0, delayMs) : Math.max(delayMs, elapsed < minGapMs ? minGapMs - elapsed : 0);
  if (cloudChatsMirrorTimer) clearTimeout(cloudChatsMirrorTimer);
  cloudChatsMirrorTimer = setTimeout(() => {
    cloudChatsMirrorTimer = null;
    syncChatsToCloudNow({ force })
      .catch(() => false)
      .finally(() => {
        if (pendingCloudChatsResync) {
          pendingCloudChatsResync = false;
          scheduleCloudChatsMirror({ delayMs: 800, minGapMs: 2500, force: false });
        }
      });
  }, waitMs);
}

async function mirrorLiveChatsToCloud({ force = false } = {}) {
  if (!isCloudSignedIn() || !chatsState.bridgeOnline) return false;
  scheduleCloudChatsMirror({ delayMs: force ? 0 : 900, force });
  return true;
}

export async function syncChatsToCloudNow({ force = true } = {}) {
  if (!isCloudSignedIn()) return false;
  const base = await resolveBridgeBase({ includeOllama: false });
  if (base === null) return false;
  try {
    const listData = await fetchBridgeJson(
      base,
      "/api/chats/list?status=all&grouped=1&pinned_only=1",
      { timeoutMs: 6000 }
    );
    const threads = Array.isArray(listData?.threads) ? listData.threads : [];
    const folders = Array.isArray(listData?.folders) ? listData.folders : chatsState.folders;
    const rawCounts = listData?.counts ? { ...chatsState.counts, ...listData.counts } : chatsState.counts;
    const counts = normalizeActiveChatCounts(threads, rawCounts);
    const lifetime = listData?.lifetime ? { ...chatsState.lifetime, ...listData.lifetime } : chatsState.lifetime;
    if (!threads.length) return false;
    const ok = await pushSnapshotDeduped({ threads, folders, counts, lifetime, force });
    if (ok && !chatsState.threads.length) {
      chatsState.threads = threads.filter((t) => (t?.status || "active") === "active");
      chatsState.folders = folders;
      chatsState.counts = counts;
      chatsState.lifetime = lifetime;
    }
    return ok;
  } catch {
    return false;
  }
}

let cloudSnapCache = null;
let cloudSnapFetchedAt = 0;
const CLOUD_SNAP_TTL_MS = 20_000;

if (typeof window !== "undefined") {
  window.addEventListener("aicenter:cloud-signout", () => {
    cloudSnapCache = null;
    cloudSnapFetchedAt = 0;
    lastCloudChatsPayloadHash = "";
    lastCloudChatsPushAt = 0;
    chatsState.cloudMode = false;
  });
}

async function hydrateCloudChatsIfAvailable({ force = false } = {}) {
  if (!isCloudSignedIn()) return false;
  const needFetch =
    force ||
    !cloudSnapCache ||
    !Array.isArray(cloudSnapCache.threads) ||
    cloudSnapCache.threads.length === 0 ||
    Date.now() - cloudSnapFetchedAt > CLOUD_SNAP_TTL_MS;
  let snap = cloudSnapCache;
  if (needFetch) {
    const fresh = await fetchCloudChatsSnapshot();
    if (fresh && Array.isArray(fresh.threads) && fresh.threads.length > 0) {
      snap = fresh;
      cloudSnapCache = fresh;
      cloudSnapFetchedAt = Date.now();
      saveOfflineChatsSnapshot({
        threads: fresh.threads,
        folders: fresh.folders,
        counts: fresh.counts,
        lifetime: fresh.lifetime,
        version: "7.13",
      }).catch(() => {});
    }
  }
  if (!snap || !Array.isArray(snap.threads) || snap.threads.length === 0) return false;
  chatsState.cloudMode = true;
  chatsState.offlineSnapshot = false;
  chatsState.snapshotCachedAt = snap.cachedAt || "";
  chatsState.folders = Array.isArray(snap.folders) ? snap.folders : [];
  chatsState.counts = normalizeActiveChatCounts(
    snap.threads,
    snap.counts ? { ...chatsState.counts, ...snap.counts } : chatsState.counts
  );
  if (snap.lifetime) chatsState.lifetime = { ...chatsState.lifetime, ...snap.lifetime };
  chatsState.threads = applyOfflineFiltersToSnapshot(snap);
  chatsState.initialized = true;
  return true;
}

export async function refreshChatsFromCloudSilent({ force = false } = {}) {
  if (!isCloudSignedIn() || chatsState.bridgeOnline === true || chatsState.loading || autoRefreshInFlight) {
    return false;
  }
  const prevSig = computeChatsDataSignature({
    threads: chatsState.threads,
    folders: chatsState.folders,
    counts: chatsState.counts,
    ollama: chatsState.ollama,
    embeddingsCount: chatsState.embeddingsCount,
    lifetime: chatsState.lifetime,
  });
  const prevCachedAt = chatsState.snapshotCachedAt;
  const okCloud = await hydrateCloudChatsIfAvailable({ force });
  if (!okCloud) return false;
  const nextSig = computeChatsDataSignature({
    threads: chatsState.threads,
    folders: chatsState.folders,
    counts: chatsState.counts,
    ollama: chatsState.ollama,
    embeddingsCount: chatsState.embeddingsCount,
    lifetime: chatsState.lifetime,
  });
  if (nextSig !== prevSig || chatsState.snapshotCachedAt !== prevCachedAt) {
    lastDataSignature = nextSig;
    pendingSilentRender = true;
    notify();
    return true;
  }
  return false;
}

async function hydrateOfflineSnapshotIfAvailable() {
  const snap = await loadOfflineChatsSnapshot();
  if (!snap) return false;
  chatsState.offlineSnapshot = true;
  chatsState.snapshotCachedAt = snap.cachedAt || "";
  chatsState.folders = Array.isArray(snap.folders) ? snap.folders : [];
  chatsState.counts = normalizeActiveChatCounts(
    snap.threads,
    snap.counts ? { ...chatsState.counts, ...snap.counts } : chatsState.counts
  );
  if (snap.lifetime) chatsState.lifetime = { ...chatsState.lifetime, ...snap.lifetime };
  chatsState.threads = applyOfflineFiltersToSnapshot(snap);
  chatsState.initialized = true;
  return true;
}

export async function probeChatsHealth({ includeOllama = false } = {}) {
  if (isMobileRemoteClient()) {
    chatsState.bridgeOnline = false;
    chatsState.initialized = true;
    const okCloud = await hydrateCloudChatsIfAvailable();
    if (!okCloud) await hydrateOfflineSnapshotIfAvailable();
    notify();
    return null;
  }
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
        if (health.settings) chatsState.settings = { ...chatsState.settings, ...health.settings };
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
        if (isCloudSignedIn() && !isMobileRemoteClient()) {
          syncChatsToCloudNow({ force: false }).catch(() => {});
        }
        return health;
      }
    } catch {
      // offline
    }
  }
  chatsState.bridgeOnline = false;
  chatsState.initialized = true;
  const okCloud = await hydrateCloudChatsIfAvailable();
  if (!okCloud) await hydrateOfflineSnapshotIfAvailable();
  notify();
  return null;
}

export async function refreshChats({ includeOllama = true, forceCloud = false } = {}) {
  const mySeq = ++refreshSeq;
  chatsState.loading = true;
  chatsState.lastError = "";
  notify();

  try {
    const wasOfflineOrUninit = !(chatsState.bridgeBase !== null && chatsState.bridgeOnline);
    const base = await resolveBridgeBase({ includeOllama: Boolean(includeOllama && wasOfflineOrUninit) });
    if (base === null) {
      const okCloud = await hydrateCloudChatsIfAvailable({ force: Boolean(includeOllama || forceCloud) });
      if (!okCloud) await hydrateOfflineSnapshotIfAvailable();
      chatsState.loading = false;
      chatsState.initialized = true;
      notify();
      return okCloud;
    }

    const f = chatsState.filters;
    const params = new URLSearchParams();
    if (f.folder && f.folder !== "all") params.set("folder", f.folder);
    if (f.status && f.status !== "all") params.set("status", f.status);
    if (f.activity && f.activity !== "all") params.set("activity", f.activity);
    if (f.health && f.health !== "all") params.set("health", f.health);
    if (f.memory && f.memory !== "all") params.set("memory", f.memory);
    if (f.tag && f.tag.trim()) params.set("tag", f.tag.trim());
    if (f.sort && f.sort !== "manual") params.set("sort", f.sort);
    if (f.q && f.q.trim()) params.set("q", f.q.trim());
    params.set("grouped", f.grouped ? "1" : "0");
    params.set("pinned_only", f.pinnedOnly ? "1" : "0");

    const needHealthCall = Boolean(includeOllama) && (Date.now() - lastOllamaHealthAt > 3000);
    const [listData, healthData] = await Promise.all([
      fetchBridgeJson(base, `/api/chats/list?${params.toString()}`, { timeoutMs: 4500 }),
      needHealthCall
        ? fetchBridgeJson(base, "/api/chats/health?ollama=1", { timeoutMs: 2500 }).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (healthData && healthData.ok && healthData.ollama) {
      lastOllamaHealthAt = Date.now();
    }

    if (mySeq !== refreshSeq) return true;
    chatsState.bridgeOnline = true;
    chatsState.cloudMode = false;
    chatsState.offlineSnapshot = false;
    chatsState.initialized = true;
    chatsState.threads = Array.isArray(listData.threads) ? listData.threads : [];
    chatsState.folders = Array.isArray(listData.folders) ? listData.folders : [];
    if (listData.counts) chatsState.counts = { ...chatsState.counts, ...listData.counts };
    if (listData.lifetime) chatsState.lifetime = { ...chatsState.lifetime, ...listData.lifetime };
    if (healthData && healthData.ok) {
      chatsState.version = healthData.version || chatsState.version;
      chatsState.fts5Ready = Boolean(healthData.fts5Ready);
      if (healthData.ollama) chatsState.ollama = healthData.ollama;
      if (healthData.settings) chatsState.settings = { ...chatsState.settings, ...healthData.settings };
      if (healthData.stats) chatsState.embeddingsCount = Number(healthData.stats.embeddings || 0);
    }
    // Limpar IDs selecionados que já não existam nos threads visíveis
    if (chatsState.selectedIds.size > 0) {
      const validIds = new Set(chatsState.threads.map((t) => t.id));
      for (const sid of Array.from(chatsState.selectedIds)) {
        if (!validIds.has(sid)) chatsState.selectedIds.delete(sid);
      }
    }
    silentConsecutiveFailures = 0;
    lastFetchCompletedAt = Date.now();
    lastDataSignature = computeChatsDataSignature({
      threads: chatsState.threads,
      folders: chatsState.folders,
      counts: chatsState.counts,
      ollama: chatsState.ollama,
      embeddingsCount: chatsState.embeddingsCount,
      lifetime: chatsState.lifetime,
    });
    chatsState.lastError = "";
    const isUnfilteredBase =
      (!f.folder || f.folder === "all") &&
      (!f.q || !f.q.trim()) &&
      (!f.tag || !f.tag.trim()) &&
      (!f.health || f.health === "all") &&
      (!f.activity || f.activity === "all") &&
      (!f.memory || f.memory === "all") &&
      f.status === "active";
    if (isUnfilteredBase && chatsState.threads.length > 0) {
      saveOfflineChatsSnapshot({
        threads: chatsState.threads,
        folders: chatsState.folders,
        counts: chatsState.counts,
        lifetime: chatsState.lifetime,
        version: chatsState.version,
      }).catch(() => {});
      mirrorLiveChatsToCloud({ force: false }).catch(() => {});
    }
    return true;
  } catch (err) {
    if (mySeq !== refreshSeq) return false;
    chatsState.lastError = err.message || "Falha ao carregar chats locais.";
    chatsState.bridgeOnline = false;
    const okCloud = await hydrateCloudChatsIfAvailable();
    if (!okCloud) await hydrateOfflineSnapshotIfAvailable();
    return okCloud;
  } finally {
    if (mySeq === refreshSeq) {
      chatsState.loading = false;
      notify();
    }
  }
}

export async function refreshChatsSilent({ includeOllama = false } = {}) {
  if (autoRefreshInFlight || chatsState.loading || chatsState.batchSummarize.running) {
    return false;
  }
  const mySeq = refreshSeq;
  autoRefreshInFlight = true;
  try {
    const base = await resolveBridgeBase();
    if (base === null) {
      if (isCloudSignedIn()) {
        if (Date.now() - cloudSnapFetchedAt >= CLOUD_SNAP_TTL_MS) {
          const prevCachedAt = chatsState.snapshotCachedAt;
          const okCloud = await hydrateCloudChatsIfAvailable({ force: true });
          if (okCloud && chatsState.snapshotCachedAt !== prevCachedAt) {
            pendingSilentRender = true;
            notify();
            return true;
          }
        }
        return false;
      }
      silentConsecutiveFailures += 1;
      if (silentConsecutiveFailures >= 2 && chatsState.bridgeOnline !== false) {
        chatsState.bridgeOnline = false;
        pendingSilentRender = true;
        notify();
      }
      return false;
    }

    const f = chatsState.filters;
    const params = new URLSearchParams();
    if (f.folder && f.folder !== "all") params.set("folder", f.folder);
    if (f.status && f.status !== "all") params.set("status", f.status);
    if (f.activity && f.activity !== "all") params.set("activity", f.activity);
    if (f.health && f.health !== "all") params.set("health", f.health);
    if (f.memory && f.memory !== "all") params.set("memory", f.memory);
    if (f.tag && f.tag.trim()) params.set("tag", f.tag.trim());
    if (f.sort && f.sort !== "manual") params.set("sort", f.sort);
    if (f.q && f.q.trim()) params.set("q", f.q.trim());
    params.set("grouped", f.grouped ? "1" : "0");
    params.set("pinned_only", f.pinnedOnly ? "1" : "0");

    const [listData, healthData] = await Promise.all([
      fetchBridgeJson(base, `/api/chats/list?${params.toString()}`, { timeoutMs: 4500 }),
      includeOllama
        ? fetchBridgeJson(base, "/api/chats/health?ollama=1", { timeoutMs: 2500 }).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (mySeq !== refreshSeq) return false;
    silentConsecutiveFailures = 0;
    lastFetchCompletedAt = Date.now();

    const nextThreads = Array.isArray(listData.threads) ? listData.threads : [];
    const nextFolders = Array.isArray(listData.folders) ? listData.folders : [];
    const nextCounts = listData.counts ? { ...chatsState.counts, ...listData.counts } : chatsState.counts;
    const nextLifetime = listData.lifetime ? { ...chatsState.lifetime, ...listData.lifetime } : chatsState.lifetime;
    const nextOllama = healthData && healthData.ok && healthData.ollama ? healthData.ollama : chatsState.ollama;
    const nextEmbCount =
      healthData && healthData.ok && healthData.stats
        ? Number(healthData.stats.embeddings || 0)
        : chatsState.embeddingsCount;

    const wasOffline = chatsState.bridgeOnline === false;
    const nextSig = computeChatsDataSignature({
      threads: nextThreads,
      folders: nextFolders,
      counts: nextCounts,
      ollama: nextOllama,
      embeddingsCount: nextEmbCount,
      lifetime: nextLifetime,
    });

    if (!wasOffline && nextSig === lastDataSignature) {
      return false;
    }

    lastDataSignature = nextSig;
    chatsState.bridgeOnline = true;
    chatsState.cloudMode = false;
    chatsState.offlineSnapshot = false;
    chatsState.initialized = true;
    chatsState.threads = nextThreads;
    chatsState.folders = nextFolders;
    chatsState.counts = nextCounts;
    chatsState.lifetime = nextLifetime;
    if (healthData && healthData.ok) {
      chatsState.version = healthData.version || chatsState.version;
      chatsState.fts5Ready = Boolean(healthData.fts5Ready);
      if (healthData.ollama) chatsState.ollama = healthData.ollama;
      if (healthData.settings) chatsState.settings = { ...chatsState.settings, ...healthData.settings };
      if (healthData.stats) chatsState.embeddingsCount = Number(healthData.stats.embeddings || 0);
    }
    if (chatsState.selectedIds.size > 0) {
      const validIds = new Set(chatsState.threads.map((t) => t.id));
      for (const sid of Array.from(chatsState.selectedIds)) {
        if (!validIds.has(sid)) chatsState.selectedIds.delete(sid);
      }
    }
    chatsState.lastError = "";
    pendingSilentRender = true;
    notify();
    if (isCloudSignedIn() && !isMobileRemoteClient()) {
      scheduleCloudChatsMirror({ delayMs: 900, force: false });
    }
    return true;
  } catch {
    silentConsecutiveFailures += 1;
    if (silentConsecutiveFailures >= 2 && chatsState.bridgeOnline !== false) {
      chatsState.bridgeOnline = false;
      pendingSilentRender = true;
      notify();
    }
    return false;
  } finally {
    autoRefreshInFlight = false;
  }
}

export function startChatsAutoRefresh({ shouldPause = null, intervalMs = 15000 } = {}) {
  autoRefreshShouldPause = typeof shouldPause === "function" ? shouldPause : null;
  if (autoRefreshTimerId !== null) return;

  let pollTicks = 0;
  const runTick = ({ forceOllama = false } = {}) => {
    if (document.hidden) return;
    if (autoRefreshShouldPause && autoRefreshShouldPause()) return;
    pollTicks += 1;
    const checkOllama = forceOllama || pollTicks % 4 === 0;
    refreshChatsSilent({ includeOllama: checkOllama }).catch(() => {});
  };

  autoRefreshTimerId = setInterval(() => runTick(), Math.max(5000, Number(intervalMs) || 15000));
  autoRefreshVisHandler = () => {
    if (!document.hidden && Date.now() - lastFetchCompletedAt >= 5000) {
      runTick({ forceOllama: false });
    }
  };
  document.addEventListener("visibilitychange", autoRefreshVisHandler);
}

export function stopChatsAutoRefresh() {
  if (autoRefreshTimerId !== null) {
    clearInterval(autoRefreshTimerId);
    autoRefreshTimerId = null;
  }
  if (autoRefreshVisHandler) {
    document.removeEventListener("visibilitychange", autoRefreshVisHandler);
    autoRefreshVisHandler = null;
  }
  autoRefreshShouldPause = null;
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
  if (myFtsSeq !== ftsSeq) return [];
  if (base === null) {
    const localHits = await searchLocalSnapshotThreads(clean, limit);
    if (myFtsSeq !== ftsSeq) return [];
    chatsState.ftsQuery = clean;
    chatsState.ftsResults = localHits;
    chatsState.ftsSemanticUsed = false;
    chatsState.ftsLoading = false;
    notify();
    return localHits;
  }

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

async function searchLocalSnapshotThreads(cleanQuery, limit = 12) {
  const q = foldText(String(cleanQuery || "").trim());
  if (q.length < 2) return [];
  let source = cloudSnapCache?.threads || (chatsState.threads.length ? chatsState.threads : null);
  if (!source || !source.length) {
    const snap = await loadOfflineChatsSnapshot();
    source = Array.isArray(snap?.threads) ? snap.threads : [];
  }
  const scored = [];
  for (const th of source) {
    if (!th || !th.id) continue;
    const fTitle = foldText(th.title);
    const fSum = foldText(th.summary);
    const fState = foldText(th.current_state);
    const fNotes = foldText(th.notes);
    const fTags = (th.tags || []).map((tg) => foldText(tg)).join(" ");
    let score = 0;
    let snippet = th.summary || th.current_state || th.notes || "";
    let matchSource = "summary";
    if (fTitle.includes(q)) { score += 5; matchSource = "title"; }
    if (fTags.includes(q)) { score += 4; matchSource = "tag"; }
    if (fSum.includes(q)) { score += 3; snippet = th.summary; }
    if (fState.includes(q)) { score += 2; if (!fSum.includes(q)) snippet = th.current_state; }
    if (fNotes.includes(q)) { score += 2; if (!fSum.includes(q) && !fState.includes(q)) snippet = th.notes; }
    if (score > 0) {
      scored.push({
        score,
        hit: {
          id: th.id,
          chat_id: th.id,
          title: th.title,
          folder_id: th.folder_id || "utilitarios",
          generation: Number(th.generation || 1),
          url: th.url || "",
          snippet: String(snippet || "").slice(0, 180),
          match_source: matchSource,
          est_tokens: Number(th.est_tokens || 0),
          turns_count: Number(th.turns_count || 0),
          context_health: th.context_health || "unknown",
          last_activity_at: th.last_activity_at || "",
        },
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || String(b.hit.last_activity_at).localeCompare(String(a.hit.last_activity_at)));
  return scored.slice(0, limit).map((s) => s.hit);
}

export async function queryChatsForPalette(query, limit = 6) {
  const clean = String(query || "").trim();
  if (clean.length < 2) return [];
  const base = await resolveBridgeBase();
  if (base === null) return searchLocalSnapshotThreads(clean, limit);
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
  if (base === null) {
    const cached = await loadOfflineChatDetail(chatId);
    if (cached) return { ...cached, offlineReadOnly: true };
    const snap = await loadOfflineChatsSnapshot();
    const th = (snap?.threads || chatsState.threads || []).find((t) => t.id === chatId);
    if (th) {
      return {
        ok: true,
        offlineReadOnly: true,
        thread: th,
        lineage: Array.isArray(th.generations) ? th.generations : [th],
        checkpoints: [],
        turns: [],
        pagination: { hasMore: false },
      };
    }
    throw new Error("Ponte local offline.");
  }
  const data = await fetchBridgeJson(
    base,
    `/api/chats/detail?id=${encodeURIComponent(chatId)}&limit=${limit}&offset=${offset}&order=${encodeURIComponent(order)}`,
    { timeoutMs: 5000 }
  );
  if (offset === 0 && data?.ok && data?.thread) {
    saveOfflineChatDetail(chatId, data).catch(() => {});
  }
  return data;
}

export async function searchChatTurns(chatId, query, { limit = 120, order = "desc", signal = null } = {}) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(
    base,
    `/api/chats/turns-search?id=${encodeURIComponent(chatId)}&q=${encodeURIComponent(query)}&limit=${limit}&order=${encodeURIComponent(order)}`,
    { timeoutMs: 5000, signal }
  );
}

export async function exportChatMarkdown(chatId) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(
    base,
    `/api/chats/export-md?id=${encodeURIComponent(chatId)}`,
    { timeoutMs: 12000 }
  );
}

export async function updateChatsSettings(patch) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/settings", {
    method: "POST",
    body: patch || {},
    timeoutMs: 5000,
  });
  if (res?.settings) {
    chatsState.settings = { ...chatsState.settings, ...res.settings };
    notify();
  }
  return res;
}

export async function openChatLocalPath(localPath) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(base, "/api/chats/open-path", {
    method: "POST",
    body: { path: String(localPath || "").trim() },
    timeoutMs: 4000,
  });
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
  scheduleCloudChatsMirror({ delayMs: 600, minGapMs: 1500, force: false });
  return res;
}

export async function bulkUpdateChats(payload) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  const res = await fetchBridgeJson(base, "/api/chats/bulk", {
    method: "POST",
    body: payload,
    timeoutMs: 6000,
  });
  clearChatSelection({ silent: true });
  await refreshChats({ includeOllama: false });
  scheduleCloudChatsMirror({ delayMs: 600, minGapMs: 1500, force: false });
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
  scheduleCloudChatsMirror({ delayMs: 600, minGapMs: 1500, force: false });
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

export async function requestChatImportHandoff(chatId) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  return fetchBridgeJson(base, "/api/chats/handoff/request", {
    method: "POST",
    body: { kind: "import_history", chat_id: chatId },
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
  clearChatSelection({ silent: true });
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

export async function summarizeChatOllama({
  chatId,
  alsoCheckpoint = false,
  queueBoot = false,
  skipEmbed = false,
  silentRefresh = false,
} = {}) {
  const base = await resolveBridgeBase();
  if (base === null) throw new Error("Ponte local offline.");
  chatsState.summarizingIds.add(chatId);
  notify();
  try {
    const res = await fetchBridgeJson(base, "/api/chats/ollama/summarize", {
      method: "POST",
      body: {
        chat_id: chatId,
        also_checkpoint: Boolean(alsoCheckpoint),
        queue_boot: Boolean(queueBoot),
        skip_embed: Boolean(skipEmbed),
      },
      timeoutMs: 245000,
    });
    if (!silentRefresh) {
      await refreshChats({ includeOllama: true });
    }
    return res;
  } finally {
    chatsState.summarizingIds.delete(chatId);
    notify();
  }
}

export function cancelBatchSummarize() {
  if (chatsState.batchSummarize.running) {
    chatsState.batchSummarize = { ...chatsState.batchSummarize, cancelled: true };
    notify();
  }
}

export async function runBatchSummarizeChats(targets, { onToast } = {}) {
  if (chatsState.batchSummarize.running) {
    onToast?.("Já existe uma geração de Fichas Vivas em lote em curso.", "warn");
    return;
  }
  const eligible = (targets || []).filter((t) => t && t.id && Number(t.turns_count || 0) > 0);
  if (!eligible.length) {
    onToast?.("Nenhum chat selecionado tem turnos indexados para resumir.", "warn");
    return;
  }
  if (!chatsState.ollama?.reachable) {
    onToast?.("Ollama local está offline. Inicia o Ollama primeiro.", "error");
    return;
  }

  chatsState.batchSummarize = {
    running: true,
    cancelled: false,
    total: eligible.length,
    done: 0,
    failed: 0,
    currentTitle: eligible[0].title || "",
  };
  notify();

  let okCount = 0;
  let failCount = 0;

  try {
    for (let i = 0; i < eligible.length; i += 1) {
      if (chatsState.batchSummarize.cancelled) break;
      const th = eligible[i];
      chatsState.batchSummarize = {
        ...chatsState.batchSummarize,
        currentTitle: th.title || th.id,
        done: i,
        failed: failCount,
      };
      notify();

      try {
        const sumRes = await summarizeChatOllama({
          chatId: th.id,
          alsoCheckpoint: false,
          queueBoot: false,
          skipEmbed: true,
          silentRefresh: true,
        });
        if (sumRes?.thread) {
          patchThreadInState(sumRes.thread);
        }
        okCount += 1;
      } catch {
        failCount += 1;
      }

      chatsState.batchSummarize = {
        ...chatsState.batchSummarize,
        done: i + 1,
        failed: failCount,
      };
      notify();
    }

    if (okCount > 0) {
      try {
        await indexChatEmbeddingsOllama({ force: false });
      } catch {
        // ignora erro de embeddings no fim
      }
    }

    const stopped = chatsState.batchSummarize.cancelled;
    onToast?.(
      stopped
        ? `Lote parado: ${okCount}/${eligible.length} Ficha(s) Viva(s) criadas.`
        : `Fichas Vivas concluídas: ${okCount}/${eligible.length}${failCount ? ` (${failCount} falhas)` : ""}.`,
      failCount > 0 && okCount === 0 ? "error" : "info"
    );
  } finally {
    chatsState.batchSummarize = {
      running: false,
      cancelled: false,
      total: 0,
      done: 0,
      failed: 0,
      currentTitle: "",
    };
    await refreshChats({ includeOllama: true });
  }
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
  if (chatsState.filters.sort !== "manual") {
    chatsState.filters = { ...chatsState.filters, sort: "manual" };
    chatsState.ui = { ...chatsState.ui, sort: "manual" };
    saveChatsUiPrefs(chatsState.ui);
  }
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
