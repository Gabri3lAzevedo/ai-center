/**
 * AI Center v8.0 — Cliente Reativo de Benchmarks Live & Novidades IA (js/aiIntel.js)
 * - Consome dados públicos 24/7 diretamente da branch órfã GitHub "live-data" (0€ · zero Supabase).
 * - Hidratação instantânea via cache localStorage (0ms) + revalidação fresca em background.
 * - Estado pessoal local: modo AI Lab ("live" | "classic"), modelos no radar, notícias lidas e guardadas.
 */

const LIVE_DATA_BASE = "https://raw.githubusercontent.com/Gabri3lAzevedo/ai-center/live-data";
const CACHE_BM_KEY = "ai_center_intel_bm_v1";
const CACHE_HIST_KEY = "ai_center_intel_hist_v1";
const CACHE_NEWS_KEY = "ai_center_intel_news_v1";
const USER_PREFS_KEY = "ai_center_intel_user_v1";

const DEFAULT_USER_STATE = {
  labMode: "live", // "live" | "classic"
  readNewsIds: [],
  savedNewsIds: [],
  compareIds: [],
};

const listeners = new Set();

function readJsonLs(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function compactForLsCache(key, value) {
  if (!value || typeof value !== "object") return value;
  if (key === CACHE_BM_KEY && value.openrouter_catalog_meta) {
    const { known_ids: _ki, ...restMeta } = value.openrouter_catalog_meta;
    return { ...value, openrouter_catalog_meta: restMeta };
  }
  if (key === CACHE_NEWS_KEY && "known_openrouter_ids" in value) {
    const { known_openrouter_ids: _kni, ...restNews } = value;
    return restNews;
  }
  return value;
}

function writeJsonLs(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(compactForLsCache(key, value)));
    return true;
  } catch (err) {
    console.warn(`[AI Intel] Falha ao guardar cache "${key}":`, err?.name || err);
    return false;
  }
}

function loadUserIntelPrefs() {
  const saved = readJsonLs(USER_PREFS_KEY, {});
  return {
    labMode: saved?.labMode === "classic" ? "classic" : "live",
    readNewsIds: Array.isArray(saved?.readNewsIds) ? saved.readNewsIds.slice(-400) : [],
    savedNewsIds: Array.isArray(saved?.savedNewsIds) ? saved.savedNewsIds.slice(-200) : [],
    compareIds: Array.isArray(saved?.compareIds) ? saved.compareIds.slice(0, 4) : [],
  };
}

const cachedBm = readJsonLs(CACHE_BM_KEY, null);
const cachedHist = readJsonLs(CACHE_HIST_KEY, null);
const cachedNews = readJsonLs(CACHE_NEWS_KEY, null);

const intelState = {
  benchmarks: cachedBm && Array.isArray(cachedBm.models) ? cachedBm : null,
  history: cachedHist && Array.isArray(cachedHist.snapshots) ? cachedHist : null,
  news: cachedNews && Array.isArray(cachedNews.items) ? cachedNews : null,
  user: loadUserIntelPrefs(),
  loading: false,
  initialized: false,
  lastFetchedAt: 0,
  error: "",
  branchMissing: false,
  cacheQuotaExceeded: false,
};

function notify() {
  for (const fn of listeners) {
    try {
      fn(intelState);
    } catch (err) {
      console.warn("[AI Intel] listener error:", err);
    }
  }
}

function persistUser() {
  writeJsonLs(USER_PREFS_KEY, intelState.user);
}

export function subscribeAiIntel(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getAiIntelState() {
  return intelState;
}

export function setLabMode(mode) {
  const next = mode === "classic" ? "classic" : "live";
  if (intelState.user.labMode === next) return;
  intelState.user = { ...intelState.user, labMode: next };
  persistUser();
  notify();
}

export function setCompareModelIds(ids) {
  const clean = Array.from(new Set((Array.isArray(ids) ? ids : []).filter(Boolean))).slice(0, 4);
  intelState.user = { ...intelState.user, compareIds: clean };
  persistUser();
  notify();
}

export function toggleCompareModelId(canonicalId) {
  if (!canonicalId) return;
  const cur = Array.isArray(intelState.user.compareIds) ? [...intelState.user.compareIds] : [];
  const idx = cur.indexOf(canonicalId);
  if (idx >= 0) {
    if (cur.length <= 2) return;
    cur.splice(idx, 1);
  } else {
    if (cur.length >= 4) cur.shift();
    cur.push(canonicalId);
  }
  setCompareModelIds(cur);
}

export function toggleSavedNews(newsId) {
  if (!newsId) return false;
  const set = new Set(intelState.user.savedNewsIds || []);
  let saved = false;
  if (set.has(newsId)) {
    set.delete(newsId);
    saved = false;
  } else {
    set.add(newsId);
    saved = true;
  }
  intelState.user = { ...intelState.user, savedNewsIds: Array.from(set).slice(-200) };
  persistUser();
  notify();
  return saved;
}

export function markNewsRead(newsId) {
  if (!newsId) return;
  const set = new Set(intelState.user.readNewsIds || []);
  if (set.has(newsId)) return;
  set.add(newsId);
  intelState.user = { ...intelState.user, readNewsIds: Array.from(set).slice(-400) };
  persistUser();
  notify();
}

export function markAllNewsRead() {
  const items = intelState.news?.items || [];
  if (!items.length) return;
  const set = new Set(intelState.user.readNewsIds || []);
  for (const it of items) {
    if (it?.id) set.add(it.id);
  }
  intelState.user = { ...intelState.user, readNewsIds: Array.from(set).slice(-400) };
  persistUser();
  notify();
}

export function getUnreadNewsCount() {
  const items = intelState.news?.items || [];
  if (!items.length) return 0;
  const readSet = new Set(intelState.user.readNewsIds || []);
  let count = 0;
  const cutoff = Date.now() - 7 * 86400 * 1000;
  for (const it of items) {
    if (!it?.id || readSet.has(it.id)) continue;
    if (it.is_highlight === false) continue;
    const ts = Date.parse(String(it.published_at || ""));
    if (!Number.isFinite(ts) || ts >= cutoff) count += 1;
  }
  return count;
}

async function fetchJsonWithTimeout(url, timeoutMs = 9000) {
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { cache: "no-cache", signal: ac?.signal });
    if (res.status === 404) return { notFound: true, data: null };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return { notFound: false, data };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

let refreshInFlight = null;
let refreshInFlightForced = false;

export async function refreshAiIntel({ force = false } = {}) {
  if (!force && intelState.lastFetchedAt && Date.now() - intelState.lastFetchedAt < 90_000) {
    return true;
  }
  if (refreshInFlight) {
    if (force && !refreshInFlightForced) {
      await refreshInFlight;
      return refreshAiIntel({ force: true });
    }
    return refreshInFlight;
  }

  intelState.loading = true;
  intelState.error = "";
  refreshInFlightForced = Boolean(force);
  notify();

  refreshInFlight = (async () => {
    const bust = force ? `?t=${Date.now()}` : "";
    try {
      const [bmRes, histRes, newsRes] = await Promise.all([
        fetchJsonWithTimeout(`${LIVE_DATA_BASE}/benchmarks_live.json${bust}`).catch((err) => ({ err })),
        fetchJsonWithTimeout(`${LIVE_DATA_BASE}/benchmarks_history.json${bust}`).catch((err) => ({ err })),
        fetchJsonWithTimeout(`${LIVE_DATA_BASE}/news_feed.json${bust}`).catch((err) => ({ err })),
      ]);

      const all404 = Boolean(bmRes.notFound && newsRes.notFound);
      intelState.branchMissing = all404;

      let anyOk = false;
      if (bmRes.data && Array.isArray(bmRes.data.models)) {
        intelState.benchmarks = bmRes.data;
        if (!writeJsonLs(CACHE_BM_KEY, bmRes.data)) intelState.cacheQuotaExceeded = true;
        anyOk = true;
      }
      if (histRes.data && Array.isArray(histRes.data.snapshots)) {
        intelState.history = histRes.data;
        if (!writeJsonLs(CACHE_HIST_KEY, histRes.data)) intelState.cacheQuotaExceeded = true;
      }
      if (newsRes.data && Array.isArray(newsRes.data.items)) {
        intelState.news = newsRes.data;
        if (!writeJsonLs(CACHE_NEWS_KEY, newsRes.data)) intelState.cacheQuotaExceeded = true;
        anyOk = true;
      }

      // Inicializar comparador radar com Top 3 se ainda vazio
      if (intelState.benchmarks?.models?.length && (!intelState.user.compareIds || intelState.user.compareIds.length < 2)) {
        const top3 = intelState.benchmarks.models
          .filter((m) => m.composite_score !== null && m.sources_count >= 2)
          .slice(0, 3)
          .map((m) => m.canonical_id);
        if (top3.length >= 2) {
          intelState.user = { ...intelState.user, compareIds: top3 };
          persistUser();
        }
      }

      if (anyOk) {
        intelState.lastFetchedAt = Date.now();
        intelState.error = "";
      } else if (all404) {
        intelState.error = 'Branch "live-data" ainda não publicada no GitHub.';
      } else if (!intelState.benchmarks && !intelState.news) {
        intelState.error = "Sem ligação à branch live-data (modo offline sem cache prévia).";
      }
      return anyOk;
    } finally {
      intelState.loading = false;
      intelState.initialized = true;
      refreshInFlight = null;
      refreshInFlightForced = false;
      notify();
    }
  })();

  return refreshInFlight;
}

let intelAutoRefreshWired = false;
const AUTO_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export async function initAiIntel() {
  if (!intelAutoRefreshWired && typeof document !== "undefined") {
    intelAutoRefreshWired = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      if (!intelState.lastFetchedAt || Date.now() - intelState.lastFetchedAt >= AUTO_REFRESH_INTERVAL_MS) {
        refreshAiIntel({ force: false }).catch(() => {});
      }
    });
  }
  if (intelState.initialized) return;
  await refreshAiIntel({ force: false });
}
